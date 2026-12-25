"use client";

import { useState, useEffect } from "react";
import { createClient } from "@/utils/supabase/client";
import { LocalSqliteStore, getCanonicalRestaurantId, generateUUID } from "@/lib/localSqliteStore";
import { patchRestaurantBgConfig } from "@/utils/adminConfig";
import { SyncBus } from "@/utils/syncBus";
import { OfflineSyncEngine } from "@/lib/offlineSyncEngine";
import { Loader2, Plus, Trash2, Edit2, Download, Users, AlertTriangle, Link as LinkIcon, Search, CheckCircle2, QrCode, Layers } from "lucide-react";
import QRCode from "react-qr-code";
import { normalizeTableIdentifier } from "@/utils/tableSessionPin";

interface Location {
  id: string;
  restaurant_id: string;
  type: string;
  name: string;
  secure_code: string;
  isActive?: boolean;
  capacity?: number;
  zone?: string;
}

export default function TableManagerPage() {
  const supabase = createClient();
  const [loading, setLoading] = useState(true);
  const [restaurantId, setRestaurantId] = useState<string | null>(null);
  const [restaurantSlug, setRestaurantSlug] = useState<string>('');
  const [businessType, setBusinessType] = useState<string>('RESTAURANT');
  const [locations, setLocations] = useState<Location[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  
  // Zone State
  const [zones, setZones] = useState<string[]>([]);
  const [tableZones, setTableZones] = useState<Record<string, string>>({});
  const [selectedZoneFilter, setSelectedZoneFilter] = useState<string>('ALL');
  const [isCreatingNewZone, setIsCreatingNewZone] = useState<boolean>(false);

  // Modals & Feedback State
  const [showAddModal, setShowAddModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  
  // Delete State
  const [locToDelete, setLocToDelete] = useState<Location | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');

  // QR Modal State
  const [qrExpanded, setQrExpanded] = useState<Location | null>(null);

  const [toast, setToast] = useState<{ visible: boolean; message: string }>({ visible: false, message: '' });

  // Form State - Zone is mandatory
  const [formData, setFormData] = useState({ id: '', name: '', capacity: 4, isActive: true, zone: '' });

  useEffect(() => {
    loadLocations();
    const handleSyncCompleted = () => {
      loadLocations();
    };
    window.addEventListener("tabletapy_sync_completed", handleSyncCompleted);
    return () => window.removeEventListener("tabletapy_sync_completed", handleSyncCompleted);
  }, []);

  // Sync zones with localStorage and cloud configuration
  const syncZones = async (restId: string, updatedTableZones: Record<string, string>, updatedZonesList: string[]) => {
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(`tabletapy_table_zones_${restId}`, JSON.stringify(updatedTableZones));
        localStorage.setItem(`tabletapy_restaurant_zones_${restId}`, JSON.stringify(updatedZonesList));
        window.dispatchEvent(new CustomEvent('tabletapy_locations_updated'));
      } catch {}
    }
    try {
      await patchRestaurantBgConfig(supabase, restId, {
        tableZones: updatedTableZones,
        zones: updatedZonesList,
      });
    } catch (e) {
      console.error('Failed to sync zones to Supabase:', e);
    }
  };

  async function loadLocations() {
    try {
      setLoading(true);
      let restId = await getCanonicalRestaurantId(supabase);
      if (!restId) return;
      setRestaurantId(restId);

      // Instant 0ms hydration from local SQLite
      const localTables = await LocalSqliteStore.getTables(restId);
      if (localTables && localTables.length > 0) {
        setLocations(localTables as any);
        setLoading(false);
      }

      // Load zones from localStorage & cloud config
      let loadedTableZones: Record<string, string> = {};
      let loadedZonesList: string[] = [];

      if (typeof window !== 'undefined') {
        try {
          const rawTableZones = localStorage.getItem(`tabletapy_table_zones_${restId}`);
          if (rawTableZones) loadedTableZones = JSON.parse(rawTableZones);
          const rawZonesList = localStorage.getItem(`tabletapy_restaurant_zones_${restId}`);
          if (rawZonesList) loadedZonesList = JSON.parse(rawZonesList);
        } catch {}
      }

      const { data: restData } = await supabase.from('restaurants').select('slug, business_type, bg_image').eq('id', restId).single();
      if (restData) {
        setRestaurantSlug(restData.slug);
        setBusinessType(restData.business_type || 'RESTAURANT');
        if (restData.bg_image) {
          try {
            const parsed = typeof restData.bg_image === 'string' ? JSON.parse(restData.bg_image) : restData.bg_image;
            if (parsed?.tableZones && typeof parsed.tableZones === 'object') {
              // Trust cloud tableZones map cleanly (avoid resurrecting deleted local keys)
              loadedTableZones = { ...parsed.tableZones };
              if (typeof window !== 'undefined') {
                localStorage.setItem(`tabletapy_table_zones_${restId}`, JSON.stringify(loadedTableZones));
              }
            }
            if (Array.isArray(parsed?.zones)) {
              loadedZonesList = parsed.zones.map((z: any) => String(z || '').trim()).filter(Boolean);
            }
          } catch {}
        }
      }

      const { data: locData } = await supabase.from('locations').select('*').eq('restaurant_id', restId).order('name', { ascending: true });
      
      if (locData) {
        const localTables = await LocalSqliteStore.getTables(restId);

        // Reconcile pending unsynced mutations (inserts, updates, deletes)
        const pendingMutations = await LocalSqliteStore.getPendingMutations(restId).catch(() => []);
        const pendingInserts = new Map<string, any>();
        const pendingUpdates = new Map<string, any>();
        const pendingDeletes = new Set<string>();

        for (const m of (pendingMutations || [])) {
          if (m.entity === 'TABLE') {
            const tableId = m.payload?.id;
            if (!tableId) continue;
            if (m.action === 'INSERT') pendingInserts.set(tableId, m.payload);
            else if (m.action === 'UPDATE') pendingUpdates.set(tableId, m.payload);
            else if (m.action === 'DELETE') pendingDeletes.add(tableId);
          }
        }

        // Clean stale IDs out of loadedTableZones
        const activeIds = new Set<string>([
          ...locData.map((l: any) => l.id),
          ...Array.from(pendingInserts.keys()),
        ]);
        const cleanedTableZones: Record<string, string> = {};
        Object.entries(loadedTableZones).forEach(([k, v]) => {
          if (activeIds.has(k) && !pendingDeletes.has(k) && String(v || '').trim()) {
            cleanedTableZones[k] = String(v).trim();
          }
        });

        const mappedCloud = locData.map(loc => ({ 
          ...loc, 
          isActive: true,
          capacity: 4,
          zone: cleanedTableZones[loc.id] || (loc as any).zone || loadedZonesList[0] || 'Main Floor'
        }));

        // 1. Exclude tables pending deletion
        let combined = mappedCloud.filter((tbl) => !pendingDeletes.has(tbl.id));

        // 2. Apply pending local updates (e.g. name edits, zone adjustments, capacity)
        combined = combined.map((tbl) => {
          if (pendingUpdates.has(tbl.id)) {
            const upd = pendingUpdates.get(tbl.id);
            return {
              ...tbl,
              ...(upd.name ? { name: upd.name } : {}),
              ...(upd.zone ? { zone: upd.zone } : {}),
              ...(upd.capacity !== undefined ? { capacity: upd.capacity } : {}),
              ...(upd.isActive !== undefined ? { isActive: upd.isActive } : {}),
            };
          }
          return tbl;
        });

        // 3. Include newly inserted tables from SQLite that haven't hit the cloud yet
        for (const lt of localTables) {
          if (pendingInserts.has(lt.id) && !combined.some((c) => c.id === lt.id)) {
            combined.push({
              id: lt.id,
              restaurant_id: restId,
              name: lt.name,
              type: lt.type || 'TABLE',
              isActive: lt.is_active !== false,
              capacity: lt.capacity || 4,
              zone: lt.zone || cleanedTableZones[lt.id] || loadedZonesList[0] || 'Main Floor'
            } as any);
          }
        }

        // Only keep zones that actually have at least 1 table (no ghost empty zones!)
        const activeZoneSet = new Set<string>();
        combined.forEach((tbl: any) => {
          const z = (cleanedTableZones[tbl.id] || tbl.zone || 'Main Floor').trim() || 'Main Floor';
          cleanedTableZones[tbl.id] = z;
          activeZoneSet.add(z);
        });
        const finalZones = loadedZonesList.filter((z) => activeZoneSet.has(z));
        activeZoneSet.forEach((z) => {
          if (!finalZones.includes(z)) finalZones.push(z);
        });

        setZones(finalZones);
        setTableZones(cleanedTableZones);
        if (typeof window !== 'undefined') {
          try {
            localStorage.setItem(`tabletapy_table_zones_${restId}`, JSON.stringify(cleanedTableZones));
            localStorage.setItem(`tabletapy_restaurant_zones_${restId}`, JSON.stringify(finalZones));
          } catch {}
        }

        setLocations(combined);
        LocalSqliteStore.saveTables(
          restId,
          combined.map((l: any) => ({
            id: l.id,
            restaurant_id: restId,
            name: l.name,
            type: l.type,
            capacity: l.capacity,
            zone: l.zone || 'Main Floor',
            is_active: l.isActive !== false
          })),
          true
        ).catch(() => {});
      }
    } catch (err) {
      console.error(err);
    } finally {
      setTimeout(() => setLoading(false), 300);
    }
  }

  const triggerToast = (message: string) => {
    setToast({ visible: true, message });
    setTimeout(() => setToast({ visible: false, message: '' }), 3000);
  };

  const openAddModal = () => {
    const defaultZone = zones.length > 0 ? zones[0] : '';
    setFormData({ id: '', name: '', capacity: 4, isActive: true, zone: defaultZone });
    setIsCreatingNewZone(zones.length === 0);
    setShowAddModal(true);
  };

  const openEditModal = (loc: Location) => {
    const currentZone = loc.zone || tableZones[loc.id] || (zones.length > 0 ? zones[0] : '');
    setFormData({ 
      id: loc.id, 
      name: loc.name, 
      capacity: loc.capacity || 4,
      isActive: loc.isActive ?? true,
      zone: currentZone
    });
    setIsCreatingNewZone(!zones.includes(currentZone) && !!currentZone);
    setShowEditModal(true);
  };

  const handleSaveLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!restaurantId || !formData.name.trim()) return;

    const trimmedName = formData.name.trim().toUpperCase();
    const trimmedZone = (formData.zone || '').trim();
    const normInput = normalizeTableIdentifier(trimmedName);

    // 1. Mandatory Zone Validation
    if (!trimmedZone) {
      triggerToast('Zone is mandatory for each table');
      return;
    }

    // 2. Strict Cross-Floor / Cross-Zone Duplicate Table Name Validation (before mutating zones)
    const excludeId = showEditModal ? formData.id : null;
    const localConflict = locations.find(
      (l) =>
        l.id !== excludeId &&
        (l.name.trim().toLowerCase() === trimmedName.toLowerCase() ||
          (normInput && normalizeTableIdentifier(l.name) === normInput))
    );
    if (localConflict) {
      triggerToast(
        `Table "${localConflict.name}" already exists in zone "${localConflict.zone || 'Main Floor'}"`
      );
      return;
    }

    setIsSaving(true);

    if (typeof navigator === 'undefined' || navigator.onLine) {
      try {
        const { data: cloudLocs } = await supabase
          .from('locations')
          .select('id, name')
          .eq('restaurant_id', restaurantId);
        const cloudConflict = (cloudLocs || []).find(
          (l: any) =>
            l.id !== excludeId &&
            (String(l.name || '').trim().toLowerCase() === trimmedName.toLowerCase() ||
              (normInput && normalizeTableIdentifier(l.name || '') === normInput))
        );
        if (cloudConflict) {
          triggerToast(`Table "${cloudConflict.name}" already exists on another floor/zone`);
          setIsSaving(false);
          return;
        }
      } catch {}
    }

    // Update zones list only after duplicate checks pass
    let nextZones = [...zones];
    if (!nextZones.includes(trimmedZone)) {
      nextZones.push(trimmedZone);
      setZones(nextZones);
    }

    if (showAddModal) {

      const code = Math.random().toString(16).substring(2, 10);
      const tableId = generateUUID();
      const newLocObj = {
        id: tableId,
        restaurant_id: restaurantId,
        name: trimmedName,
        type: businessType === 'HOTEL' ? 'ROOM' : 'TABLE',
        secure_code: code,
        zone: trimmedZone,
        capacity: formData.capacity,
        isActive: formData.isActive
      };

      // 1. Instant 0ms SQLite Save
      await LocalSqliteStore.saveSingleTable({
        id: tableId,
        restaurant_id: restaurantId,
        name: trimmedName,
        type: newLocObj.type,
        capacity: formData.capacity,
        zone: trimmedZone,
        is_active: formData.isActive
      });

      // 2. Instant UI update & localStorage sync BEFORE broadcasting (0ms)
      const nextTableZones = { ...tableZones, [tableId]: trimmedZone };
      setTableZones(nextTableZones);
      if (typeof window !== 'undefined' && restaurantId) {
        try {
          localStorage.setItem(`tabletapy_table_zones_${restaurantId}`, JSON.stringify(nextTableZones));
          localStorage.setItem(`tabletapy_restaurant_zones_${restaurantId}`, JSON.stringify(nextZones));
        } catch {}
      }
      setLocations([...locations, newLocObj as any]);
      setShowAddModal(false);
      setIsSaving(false);
      triggerToast(`${trimmedName} added in zone "${trimmedZone}"`);

      // 3. Background cloud sync
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        LocalSqliteStore.queueMutation({
          id: 'mut_' + Date.now(),
          restaurant_id: restaurantId,
          entity: 'TABLE',
          action: 'INSERT',
          payload: newLocObj,
          created_at: new Date().toISOString()
        });
        OfflineSyncEngine.triggerSync();
      } else {
        (async () => {
          try {
            const { data, error } = await supabase.from('locations').insert({
              id: tableId,
              restaurant_id: restaurantId,
              name: trimmedName,
              type: newLocObj.type,
              secure_code: code
            }).select();
            if (error) {
              LocalSqliteStore.queueMutation({
                id: 'mut_' + Date.now(),
                restaurant_id: restaurantId,
                entity: 'TABLE',
                action: 'INSERT',
                payload: newLocObj,
                created_at: new Date().toISOString()
              });
            } else if (data && data[0]) {
              const cloudId = String(data[0].id);
              const updatedZones: Record<string, string> = { ...nextTableZones, [cloudId]: trimmedZone };
              if (cloudId !== tableId) {
                delete updatedZones[tableId];
              }
              setTableZones(updatedZones);
              syncZones(restaurantId, updatedZones, nextZones);
              LocalSqliteStore.saveSingleTable({
                id: cloudId,
                restaurant_id: restaurantId,
                name: trimmedName,
                type: newLocObj.type,
                zone: trimmedZone,
              });
              SyncBus.emit("LOCATIONS_UPDATED", restaurantId, { id: cloudId, action: "INSERT" });
            }
          } catch (e: any) {
            console.warn('[Locations] Cloud insert deferred:', e);
            LocalSqliteStore.queueMutation({
              id: 'mut_' + Date.now(),
              restaurant_id: restaurantId,
              entity: 'TABLE',
              action: 'INSERT',
              payload: newLocObj,
              created_at: new Date().toISOString()
            }).catch(() => {});
          } finally {
            OfflineSyncEngine.triggerSync();
          }
        })();
      }
    } else if (showEditModal && formData.id) {
      // Duplicate name check excluding this table
      const isDuplicate = locations.some(
        l => l.id !== formData.id && l.name.trim().toLowerCase() === trimmedName.toLowerCase()
      );
      if (isDuplicate) {
        triggerToast(`A table named "${trimmedName}" already exists`);
        setIsSaving(false);
        return;
      }

      const oldLoc = locations.find(l => l.id === formData.id);
      const oldName = oldLoc?.name.trim() || '';

      // Direct update
      let updateOk = false;
      const { data: uData, error: uErr } = await supabase
        .from('locations')
        .update({ name: trimmedName })
        .eq('id', formData.id)
        .select();

      if (!uErr && uData && uData.length > 0) {
        updateOk = true;
      } else if (oldLoc) {
        // Fallback for missing RLS UPDATE policy: delete & re-insert with identical ID and secure_code
        const { error: dErr } = await supabase.from('locations').delete().eq('id', formData.id);
        if (!dErr) {
          const { data: iData, error: iErr } = await supabase.from('locations').insert({
            id: formData.id,
            restaurant_id: restaurantId,
            type: oldLoc.type || (businessType === 'HOTEL' ? 'ROOM' : 'TABLE'),
            name: trimmedName,
            secure_code: oldLoc.secure_code
          }).select();
          if (!iErr && iData && iData.length > 0) {
            updateOk = true;
          }
        }
      }

      // 1. Instant 0ms SQLite Update
      if (restaurantId) {
        await LocalSqliteStore.saveSingleTable({
          id: formData.id,
          restaurant_id: restaurantId,
          name: trimmedName,
          capacity: formData.capacity,
          zone: trimmedZone,
          is_active: formData.isActive
        });
      }

      // 2. Instant UI update + prune empty zones + localStorage sync BEFORE broadcasting (0ms)
      const nextTableZones = { ...tableZones, [formData.id]: trimmedZone };
      const updatedLocs = locations.map(l => l.id === formData.id ? {
        ...l,
        name: trimmedName,
        capacity: formData.capacity,
        isActive: formData.isActive,
        zone: trimmedZone
      } : l);
      const activeZoneSet = new Set(
        updatedLocs.map(l => (nextTableZones[l.id] || l.zone || 'Main Floor').trim()).filter(Boolean)
      );
      const prunedZones = Array.from(activeZoneSet);
      setZones(prunedZones);
      setTableZones(nextTableZones);
      if (selectedZoneFilter !== 'ALL' && !prunedZones.includes(selectedZoneFilter)) {
        setSelectedZoneFilter('ALL');
      }
      if (typeof window !== 'undefined' && restaurantId) {
        try {
          localStorage.setItem(`tabletapy_table_zones_${restaurantId}`, JSON.stringify(nextTableZones));
          localStorage.setItem(`tabletapy_restaurant_zones_${restaurantId}`, JSON.stringify(prunedZones));
        } catch {}
      }
      setLocations(updatedLocs);
      triggerToast(`${trimmedName} updated successfully`);

      // 3. Broadcast instant cross-tab update
      if (restaurantId) {
        SyncBus.emit("LOCATIONS_UPDATED", restaurantId, { id: formData.id, action: "UPDATE" });
      }

      // 4. Cloud sync with offline fallback
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (restaurantId) {
          await LocalSqliteStore.queueMutation({
            id: 'mut_' + Date.now(),
            restaurant_id: restaurantId,
            entity: 'TABLE',
            action: 'UPDATE',
            payload: {
              id: formData.id,
              name: trimmedName,
              capacity: formData.capacity,
              zone: trimmedZone,
              isActive: formData.isActive,
              type: oldLoc?.type || (businessType === 'HOTEL' ? 'ROOM' : 'TABLE'),
              secure_code: oldLoc?.secure_code || '1234'
            },
            created_at: new Date().toISOString()
          });
        }
        OfflineSyncEngine.triggerSync();
      } else {
        (async () => {
          try {
            let updateOk = false;
            const { data: uData, error: uErr } = await supabase
              .from('locations')
              .update({ name: trimmedName })
              .eq('id', formData.id)
              .select();

            if (!uErr && uData && uData.length > 0) {
              updateOk = true;
            } else if (oldLoc) {
              const { error: dErr } = await supabase.from('locations').delete().eq('id', formData.id);
              if (!dErr) {
                const { data: iData, error: iErr } = await supabase.from('locations').insert({
                  id: formData.id,
                  restaurant_id: restaurantId,
                  type: oldLoc.type || (businessType === 'HOTEL' ? 'ROOM' : 'TABLE'),
                  name: trimmedName,
                  secure_code: oldLoc.secure_code
                }).select();
                if (!iErr && iData && iData.length > 0) {
                  updateOk = true;
                }
              }
            }

            if (!updateOk && restaurantId) {
              await LocalSqliteStore.queueMutation({
                id: 'mut_' + Date.now(),
                restaurant_id: restaurantId,
                entity: 'TABLE',
                action: 'UPDATE',
                payload: {
                  id: formData.id,
                  name: trimmedName,
                  type: oldLoc?.type || 'TABLE',
                  secure_code: oldLoc?.secure_code || '1234'
                },
                created_at: new Date().toISOString()
              });
            }

            if (restaurantId) syncZones(restaurantId, nextTableZones, prunedZones);
            if (oldName && oldName.toLowerCase() !== trimmedName.toLowerCase()) {
              try {
                await supabase.from('orders').update({ table_no: trimmedName }).eq('restaurant_id', restaurantId).ilike('table_no', oldName);
              } catch {}
            }
          } catch (cloudErr) {
            console.warn('[Locations] Cloud update deferred:', cloudErr);
            if (restaurantId) {
              await LocalSqliteStore.queueMutation({
                id: 'mut_' + Date.now(),
                restaurant_id: restaurantId,
                entity: 'TABLE',
                action: 'UPDATE',
                payload: {
                  id: formData.id,
                  name: trimmedName,
                  type: oldLoc?.type || 'TABLE',
                  secure_code: oldLoc?.secure_code || '1234'
                },
                created_at: new Date().toISOString()
              }).catch(() => {});
            }
          } finally {
            OfflineSyncEngine.triggerSync();
          }
        })();
      }
    }
    
    setIsSaving(false);
    setShowAddModal(false);
    setShowEditModal(false);
  };

  const handleDelete = async () => {
    if (!locToDelete || deleteConfirmText !== 'DELETE') return;
    const toDel = locToDelete;
    const prevLocations = locations;
    const prevTableZones = tableZones;
    const prevZones = zones;

    // 1. Instant 0ms SQLite Deletion
    if (restaurantId) {
      await LocalSqliteStore.deleteTable(restaurantId, toDel.id).catch(() => {});
    }

    // 2. Instant UI update + Prune empty zones + Synchronize localStorage immediately
    const remainingLocations = locations.filter(loc => loc.id !== toDel.id);
    const nextTableZones = { ...tableZones };
    delete nextTableZones[toDel.id];

    const remainingZoneSet = new Set(
      remainingLocations
        .map(l => (nextTableZones[l.id] || l.zone || 'Main Floor').trim())
        .filter(Boolean)
    );
    const prunedZones = zones.filter(z => remainingZoneSet.has(z));
    remainingZoneSet.forEach(z => {
      if (!prunedZones.includes(z)) prunedZones.push(z);
    });

    setTableZones(nextTableZones);
    setZones(prunedZones);
    setLocations(remainingLocations);
    if (selectedZoneFilter !== 'ALL' && !prunedZones.includes(selectedZoneFilter)) {
      setSelectedZoneFilter('ALL');
    }
    if (typeof window !== 'undefined' && restaurantId) {
      try {
        localStorage.setItem(`tabletapy_table_zones_${restaurantId}`, JSON.stringify(nextTableZones));
        localStorage.setItem(`tabletapy_restaurant_zones_${restaurantId}`, JSON.stringify(prunedZones));
        window.dispatchEvent(new CustomEvent('tabletapy_locations_updated'));
      } catch {}
    }

    setLocToDelete(null);
    setDeleteConfirmText('');
    setIsDeleting(false);

    // 3. Background / Verified Cloud Sync
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      if (restaurantId) {
        await LocalSqliteStore.queueMutation({
          id: 'mut_' + Date.now(),
          restaurant_id: restaurantId,
          entity: 'TABLE',
          action: 'DELETE',
          payload: { id: toDel.id, name: toDel.name },
          created_at: new Date().toISOString()
        });
        await syncZones(restaurantId, nextTableZones, prunedZones);
        SyncBus.emit("LOCATIONS_UPDATED", restaurantId, { id: toDel.id, action: "DELETE" });
      }
      triggerToast(`${toDel.name} deleted (queued offline)`);
      OfflineSyncEngine.triggerSync();
    } else {
      try {
        const { data: deletedRows, error } = await supabase
          .from('locations')
          .delete()
          .eq('id', toDel.id)
          .eq('restaurant_id', restaurantId)
          .select('id');

        if (!error && (!deletedRows || deletedRows.length === 0)) {
          // Verify whether the row still exists in Supabase (e.g. RLS blocked DELETE silently)
          const { data: stillExists } = await supabase
            .from('locations')
            .select('id')
            .eq('id', toDel.id)
            .maybeSingle();

          if (stillExists) {
            // Rollback local UI + keep original zone intact so it never jumps into Main Floor
            setLocations(prevLocations);
            setTableZones(prevTableZones);
            setZones(prevZones);
            if (restaurantId) {
              await LocalSqliteStore.saveSingleTable({
                id: toDel.id,
                restaurant_id: restaurantId,
                name: toDel.name,
                type: toDel.type,
                capacity: toDel.capacity,
                zone: toDel.zone,
                is_active: toDel.isActive !== false,
              }).catch(() => {});
              try {
                localStorage.setItem(`tabletapy_table_zones_${restaurantId}`, JSON.stringify(prevTableZones));
                localStorage.setItem(`tabletapy_restaurant_zones_${restaurantId}`, JSON.stringify(prevZones));
              } catch {}
            }
            triggerToast(`Could not delete ${toDel.name}: database policy rejected delete.`);
            return;
          }
        }

        if (error && restaurantId) {
          await LocalSqliteStore.queueMutation({
            id: 'mut_' + Date.now(),
            restaurant_id: restaurantId,
            entity: 'TABLE',
            action: 'DELETE',
            payload: { id: toDel.id, name: toDel.name },
            created_at: new Date().toISOString()
          });
        }

        if (restaurantId) {
          await syncZones(restaurantId, nextTableZones, prunedZones);
          SyncBus.emit("LOCATIONS_UPDATED", restaurantId, { id: toDel.id, action: "DELETE" });
        }
        triggerToast(`${toDel.name} deleted`);
      } catch (e: any) {
        console.warn('[Locations] Cloud delete deferred:', e);
        if (restaurantId) {
          await LocalSqliteStore.queueMutation({
            id: 'mut_' + Date.now(),
            restaurant_id: restaurantId,
            entity: 'TABLE',
            action: 'DELETE',
            payload: { id: toDel.id, name: toDel.name },
            created_at: new Date().toISOString()
          }).catch(() => {});
          await syncZones(restaurantId, nextTableZones, prunedZones);
        }
        triggerToast(`${toDel.name} deleted (sync queued)`);
      } finally {
        OfflineSyncEngine.triggerSync();
      }
    }
  };

  const toggleActive = (id: string, currentStatus: boolean | undefined) => {
    const locName = locations.find(l => l.id === id)?.name;
    setLocations(locs => locs.map(l => l.id === id ? { ...l, isActive: !l.isActive } : l));
    triggerToast(`${locName} is now ${!currentStatus ? 'Active' : 'Disabled'}`);
  };

  const downloadQR = (loc: Location, sourceId: string) => {
    const svg = document.getElementById(sourceId);
    if (!svg) return;
    const svgData = new XMLSerializer().serializeToString(svg);
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    const img = new Image();
    img.onload = () => {
      canvas.width = img.width;
      canvas.height = img.height;
      ctx?.drawImage(img, 0, 0);
      const pngFile = canvas.toDataURL("image/png");
      const downloadLink = document.createElement("a");
      downloadLink.download = `${loc.name}-QR.png`;
      downloadLink.href = `${pngFile}`;
      downloadLink.click();
      triggerToast(`QR Code for ${loc.name} downloaded`);
    };
    img.src = "data:image/svg+xml;base64," + btoa(svgData);
  };

  const getPortalUrl = (code: string) => {
    const slug = restaurantSlug || 'menu';
    return `https://${slug}.tabletapy.online/r/${code}?scan=true`;
  };

  const filteredLocations = locations.filter(loc => {
    const matchesSearch = loc.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (loc.zone && loc.zone.toLowerCase().includes(searchQuery.toLowerCase()));
    if (!matchesSearch) return false;
    if (selectedZoneFilter !== 'ALL' && loc.zone !== selectedZoneFilter) return false;
    return true;
  });

  return (
    <div className="flex h-screen flex-col bg-white overflow-hidden text-gray-900 font-sans relative">
      
      {/* BRAND TOAST NOTIFICATION */}
      <div className={`absolute bottom-8 right-8 z-50 transition-all duration-300 ease-out ${toast.visible ? 'translate-y-0 opacity-100' : 'translate-y-10 opacity-0 pointer-events-none'}`}>
        <div className="bg-gray-900 border-l-4 border-[#E46254] shadow-lg rounded-r-lg rounded-l-md px-5 py-3 flex items-center gap-3 min-w-[280px]">
          <CheckCircle2 size={18} className="text-[#E46254]" />
          <span className="text-[13px] font-medium text-white">{toast.message}</span>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto slim-scrollbar px-6 md:px-12 w-full relative">
        
        {/* COMPACT FLOATING SEARCH & ADD BAR */}
        <div className="sticky top-0 z-30 pt-6 pb-4 bg-white/90 backdrop-blur-2xl flex flex-col gap-3 border-b border-gray-100">
          <div className="flex flex-col md:flex-row items-center justify-between gap-4">
            <div className="relative w-full max-w-sm">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" size={16} />
              <input 
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={`Search ${locations.length} tables...`}
                className="w-full bg-gray-50 border border-gray-200 rounded-lg pl-10 pr-4 py-2.5 text-[13px] font-medium text-gray-900 placeholder:text-gray-400 outline-none focus:border-[#E46254] focus:ring-1 focus:ring-[#E46254] transition-all"
              />
            </div>

            <button 
              onClick={openAddModal}
              className="w-full md:w-auto bg-[#E46254] hover:bg-[#D35546] text-white px-5 py-2.5 rounded-lg shadow-sm active:scale-95 transition-all font-semibold text-[13px] flex items-center justify-center gap-2 cursor-pointer"
            >
              <Plus size={16} strokeWidth={3}/> Add {businessType === 'HOTEL' ? 'Room' : 'Table'}
            </button>
          </div>

          {/* Zone Filter Chips (Strictly hide empty 0-table zones) */}
          {(() => {
            const populatedZones = zones.filter(z => locations.some(l => (l.zone || 'Main Floor') === z));
            if (populatedZones.length === 0) return null;
            return (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 scrollbar-none">
                <span className="text-[11px] font-bold text-gray-400 uppercase tracking-wider mr-1 shrink-0 flex items-center gap-1">
                  <Layers size={12} /> Zones:
                </span>
                <button
                  onClick={() => setSelectedZoneFilter('ALL')}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition-all shrink-0 cursor-pointer ${
                    selectedZoneFilter === 'ALL'
                      ? 'bg-zinc-900 text-white shadow-xs'
                      : 'bg-gray-100 text-gray-600 hover:text-gray-900 border border-transparent hover:bg-gray-200 '
                  }`}
                >
                  All Zones ({locations.length})
                </button>
                {populatedZones.map(z => {
                  const count = locations.filter(l => (l.zone || 'Main Floor') === z).length;
                  return (
                    <button
                      key={z}
                      onClick={() => setSelectedZoneFilter(z)}
                      className={`px-3 py-1 rounded-lg text-xs font-bold transition-all shrink-0 cursor-pointer ${
                        selectedZoneFilter === z
                          ? 'bg-zinc-900 text-white shadow-xs'
                          : 'bg-gray-100 text-gray-600 hover:text-gray-900 border border-transparent hover:bg-gray-200 '
                      }`}
                    >
                      {z} ({count})
                    </button>
                  );
                })}
              </div>
            );
          })()}
        </div>

        {/* MAIN CONTENT - COMPACT WHITE CARDS */}
        <div className="max-w-5xl mx-auto w-full space-y-3 pb-20 mt-4">
          
          {loading ? (
            // SKELETON LOADERS
            [...Array(4)].map((_, i) => (
              <div key={i} className="bg-white border border-gray-100 rounded-xl p-5 flex items-center justify-between shadow-sm animate-pulse">
                <div className="flex items-center gap-6">
                  <div className="w-10 h-10 bg-gray-100 rounded-full"></div>
                  <div className="space-y-2">
                    <div className="h-5 w-32 bg-gray-100 rounded-md"></div>
                    <div className="h-3 w-20 bg-gray-100 rounded-md"></div>
                  </div>
                </div>
                <div className="w-12 h-12 bg-gray-100 rounded-lg hidden md:block"></div>
              </div>
            ))
          ) : filteredLocations.length === 0 ? (
            // EMPTY STATE
            <div className="py-20 flex flex-col items-center justify-center text-center">
              <div className="w-16 h-16 bg-gray-50 border border-gray-100 rounded-2xl flex items-center justify-center text-gray-400 mb-4">
                <Search size={24} />
              </div>
              <h3 className="text-lg font-bold text-gray-900 mb-1">No tables found</h3>
              <p className="text-[14px] text-gray-500 max-w-sm font-medium">Create your first table or adjust your search to see results.</p>
            </div>
          ) : (
            // WHITE CARDS
            filteredLocations.map((loc) => (
              <div 
                key={loc.id} 
                className={`rounded-2xl p-4 md:p-5 flex flex-col md:flex-row md:items-center justify-between gap-6 border transition-all duration-300 ${loc.isActive ? 'bg-white border-gray-200 hover:shadow-md ' : 'border-gray-100 bg-white/60 opacity-70'} group`}
              >
                
                {/* 1. Left: Explicit Toggle & Name */}
                <div className="flex items-center gap-5 md:gap-6 min-w-[200px]">
                  
                  {/* Sleek iOS-Style Toggle */}
                  <div className="flex flex-col items-center gap-1.5 border-r border-gray-100 pr-5">
                    <button 
                      onClick={() => toggleActive(loc.id, loc.isActive)}
                      className={`relative inline-flex h-7 w-12 items-center rounded-full transition-colors duration-300 focus:outline-none shadow-inner ${loc.isActive ? 'bg-[#E46254]' : 'bg-gray-200'}`}
                      title={loc.isActive ? 'Mark Disabled' : 'Mark Active'}
                    >
                      <span className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-sm transition-transform duration-300 ${loc.isActive ? 'translate-x-6' : 'translate-x-1'}`} />
                    </button>
                    <span className={`text-[10px] font-bold uppercase tracking-wider ${loc.isActive ? 'text-[#E46254]' : 'text-gray-400'}`}>
                      {loc.isActive ? 'Active' : 'Disabled'}
                    </span>
                  </div>

                  <div>
                    <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                      <h3 className="text-lg font-bold text-gray-900 tracking-tight leading-none">{loc.name}</h3>
                      {loc.zone && (
                        <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold bg-[#E46254]/10 text-[#E46254] border border-[#E46254]/20">
                          {loc.zone}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 text-[12px] font-semibold text-gray-500">
                      <Users size={14} className="text-gray-400"/> {loc.capacity} Seats
                    </div>
                  </div>
                </div>

                {/* 2. Middle: Clean Order Link */}
                <div className="flex-1 hidden lg:block px-4">
                  <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-1.5">Direct Ordering Link</p>
                  <a 
                    href={getPortalUrl(loc.secure_code)} 
                    target="_blank" 
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-[13px] font-medium text-[#E46254] hover:text-[#D35546] hover:underline transition-colors"
                  >
                    <LinkIcon size={14} /> 
                    {getPortalUrl(loc.secure_code).replace(/^https?:\/\//, '')}
                  </a>
                </div>

                {/* 3. Right: Always Visible Actions & QR */}
                <div className="flex items-center justify-between md:justify-end gap-6 w-full md:w-auto mt-2 md:mt-0 border-l border-gray-100 pl-5">
                  
                  {/* Polished Explicit Buttons */}
                  <div className="flex flex-col gap-2.5">
                    <button 
                      onClick={() => openEditModal(loc)}
                      className="w-24 px-3 py-2 flex items-center justify-center gap-1.5 bg-white border border-gray-200 hover:border-[#E46254] hover:text-[#E46254] text-gray-600 text-[12px] font-semibold rounded-lg transition-all shadow-sm"
                    >
                      <Edit2 size={13} strokeWidth={2.5}/> Edit
                    </button>
                    <button 
                      onClick={() => { setLocToDelete(loc); setDeleteConfirmText(''); }}
                      className="w-24 px-3 py-2 flex items-center justify-center gap-1.5 bg-white border border-gray-200 hover:border-red-500 hover:text-red-600 hover:bg-red-50 text-gray-600 text-[12px] font-semibold rounded-lg transition-all shadow-sm"
                    >
                      <Trash2 size={13} strokeWidth={2.5}/> Delete
                    </button>
                  </div>

                  {/* Clickable QR Thumbnail (Bigger, No Border) */}
                  <div 
                    onClick={() => setQrExpanded(loc)}
                    className="cursor-pointer hover:scale-105 transition-transform origin-center ml-2"
                    title="Expand QR Code"
                  >
                    <QRCode value={getPortalUrl(loc.secure_code)} size={64} viewBox={`0 0 256 256`} style={{ display: 'block' }} />
                  </div>

                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* QR EXPAND MODAL */}
      {qrExpanded && (
        <div className="fixed inset-0 z-50 bg-gray-900/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl shadow-2xl max-w-sm w-full p-8 text-center relative">
             <button 
               onClick={() => setQrExpanded(null)} 
               className="absolute top-4 right-4 w-8 h-8 flex items-center justify-center text-gray-400 hover:text-gray-900 hover:bg-gray-100 rounded-full transition-colors font-black"
             >
               ×
             </button>
             
             <h2 className="text-xl font-bold text-gray-900 mb-1">{qrExpanded.name}</h2>
             <p className="text-gray-500 text-[13px] font-medium mb-6">Scan to order from this {businessType === 'HOTEL' ? 'room' : 'table'}.</p>
             
             <div className="bg-white p-4 rounded-2xl border border-gray-200 shadow-sm inline-block mb-6">
               <QRCode 
                 id={`expanded-qr-${qrExpanded.id}`}
                 value={getPortalUrl(qrExpanded.secure_code)} 
                 size={200}
                 viewBox={`0 0 256 256`}
               />
             </div>
             
             <div className="bg-gray-50 border border-gray-100 rounded-xl p-3 mb-6 text-left">
                <p className="text-[10px] text-gray-400 uppercase font-bold tracking-widest mb-1">Direct Link</p>
                <a href={getPortalUrl(qrExpanded.secure_code)} target="_blank" rel="noreferrer" className="text-[13px] text-[#E46254] font-medium break-all hover:underline flex items-center gap-1.5">
                  <LinkIcon size={14} className="shrink-0"/> {getPortalUrl(qrExpanded.secure_code)}
                </a>
             </div>

             <button 
               onClick={() => downloadQR(qrExpanded, `expanded-qr-${qrExpanded.id}`)} 
               className="w-full py-3 bg-[#E46254] hover:bg-[#D35546] text-white font-bold rounded-xl transition-all text-[13px] shadow-sm active:scale-95 flex justify-center items-center gap-2"
             >
                <Download size={16} /> Download PNG Image
             </button>
          </div>
        </div>
      )}

      {/* REUSABLE ADD/EDIT DIALOG */}
      {(showAddModal || showEditModal) && (
        <div className="fixed inset-0 z-50 bg-gray-900/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white border border-transparent rounded-2xl shadow-xl max-w-sm w-full overflow-hidden text-gray-900">
            <div className="px-6 py-5 border-b border-gray-100">
              <h2 className="text-lg font-bold text-gray-900">
                {showAddModal ? `Add New ${businessType === 'HOTEL' ? 'Room' : 'Table'}` : `Edit Settings`}
              </h2>
            </div>
            
            <form onSubmit={handleSaveLocation} className="p-6 space-y-4">
              <div>
                <label className="block text-[12px] font-bold text-gray-700 mb-1.5">Table Name / Identifier</label>
                <input 
                  required autoFocus
                  type="text" 
                  value={formData.name} 
                  onChange={e => setFormData({...formData, name: e.target.value.toUpperCase()})} 
                  placeholder="e.g. TABLE 12"
                  className="w-full bg-white border border-gray-300 rounded-lg px-3 py-2.5 text-[13px] font-medium text-gray-900 outline-none focus:border-[#E46254] focus:ring-1 focus:ring-[#E46254] transition-all font-mono" 
                />
              </div>

              {/* Dining Zone - Mandatory with Dropdown & Create Option */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-[12px] font-bold text-gray-700">
                    Dining Zone <span className="text-[#E46254]">*</span>
                  </label>
                  {zones.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        if (isCreatingNewZone) {
                          setIsCreatingNewZone(false);
                          setFormData({ ...formData, zone: zones[0] });
                        } else {
                          setIsCreatingNewZone(true);
                          setFormData({ ...formData, zone: '' });
                        }
                      }}
                      className="text-[11px] font-bold text-[#E46254] hover:underline cursor-pointer"
                    >
                      {isCreatingNewZone ? "← Choose existing zone" : "+ Add New Zone"}
                    </button>
                  )}
                </div>

                {!isCreatingNewZone && zones.length > 0 ? (
                  <select 
                    required
                    value={formData.zone}
                    onChange={(e) => {
                      if (e.target.value === '__CREATE_NEW__') {
                        setIsCreatingNewZone(true);
                        setFormData({ ...formData, zone: '' });
                      } else {
                        setFormData({ ...formData, zone: e.target.value });
                      }
                    }}
                    className="w-full bg-white border border-gray-300 rounded-lg px-3 py-2.5 text-[13px] font-medium outline-none focus:border-[#E46254] focus:ring-1 focus:ring-[#E46254] transition-all cursor-pointer"
                  >
                    <option value="" disabled>Select a zone</option>
                    {zones.map((z) => (
                      <option key={z} value={z}>{z}</option>
                    ))}
                    <option value="__CREATE_NEW__">+ Create another zone...</option>
                  </select>
                ) : (
                  <div>
                    <input 
                      required
                      type="text" 
                      value={formData.zone} 
                      onChange={e => setFormData({...formData, zone: e.target.value})} 
                      placeholder="e.g. Ground Floor, Balcony, Rooftop"
                      className="w-full bg-white border border-gray-300 rounded-lg px-3 py-2.5 text-[13px] font-medium outline-none focus:border-[#E46254] focus:ring-1 focus:ring-[#E46254] transition-all" 
                    />
                    <p className="text-[11px] text-gray-400 mt-1">
                      Once added, this zone becomes available in the dropdown for other tables.
                    </p>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-[12px] font-bold text-gray-700 mb-1.5">Seat Capacity</label>
                <input 
                  required 
                  type="number" min="1" max="20"
                  value={formData.capacity} 
                  onChange={e => setFormData({...formData, capacity: parseInt(e.target.value) || 1})} 
                  className="w-full bg-white border border-gray-300 rounded-lg px-3 py-2.5 text-[13px] font-medium outline-none focus:border-[#E46254] focus:ring-1 focus:ring-[#E46254] transition-all" 
                />
              </div>

              <div className="pt-2 flex flex-col gap-2.5">
                <button 
                  type="submit" 
                  disabled={isSaving} 
                  className="w-full bg-[#E46254] hover:bg-[#D35546] text-white px-4 py-2.5 rounded-lg text-[13px] font-bold shadow-sm active:scale-95 transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isSaving ? <Loader2 size={16} className="animate-spin" /> : "Save Details"}
                </button>
                <button 
                  type="button" 
                  onClick={() => { setShowAddModal(false); setShowEditModal(false); }}
                  className="w-full px-4 py-2.5 text-[13px] font-semibold text-gray-600 hover:bg-gray-50 rounded-lg transition-colors border border-gray-200 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* 2-STEP DELETE CONFIRMATION DIALOG */}
      {locToDelete && (
        <div className="fixed inset-0 z-50 bg-gray-900/60 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl shadow-xl max-w-sm w-full p-6 text-center">
            <div className="w-14 h-14 bg-red-50 rounded-full flex items-center justify-center text-red-500 mx-auto mb-4">
               <AlertTriangle size={28} />
            </div>
            <h2 className="text-lg font-bold text-gray-900 mb-2">Delete {locToDelete.name}?</h2>
            <p className="text-[13px] text-gray-600 font-medium mb-6">
              This action is permanent and will instantly invalidate the physical QR code.
            </p>
            
            <div className="text-left mb-6">
              <label className="block text-[11px] font-bold text-gray-500 uppercase tracking-widest mb-2 text-center">
                Type <span className="text-red-600 font-black">DELETE</span> to confirm
              </label>
              <input 
                type="text" 
                autoFocus
                value={deleteConfirmText}
                onChange={e => setDeleteConfirmText(e.target.value.toUpperCase())}
                placeholder="DELETE"
                className="w-full bg-gray-50 border border-gray-200 rounded-lg px-3 py-2.5 text-center text-[13px] font-bold outline-none focus:border-red-400 focus:ring-1 focus:ring-red-400 transition-all uppercase"
              />
            </div>

            <div className="flex flex-col gap-2.5">
              <button 
                onClick={handleDelete}
                disabled={isDeleting || deleteConfirmText !== 'DELETE'}
                className="w-full py-2.5 bg-red-600 hover:bg-red-700 disabled:bg-red-300 text-white font-bold rounded-lg transition-all text-[13px] shadow-sm active:scale-95 flex justify-center items-center"
              >
                {isDeleting ? <Loader2 size={16} className="animate-spin" /> : "Permanently Delete"}
              </button>
              <button 
                onClick={() => { setLocToDelete(null); setDeleteConfirmText(''); }}
                className="w-full py-2.5 text-gray-600 font-semibold hover:bg-gray-50 rounded-lg transition-all text-[13px] border border-gray-200"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
