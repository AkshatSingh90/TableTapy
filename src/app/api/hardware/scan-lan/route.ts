import { NextRequest, NextResponse } from 'next/server';
import net from 'net';
import os from 'os';
import { authorizeHardwareRequest } from '@/utils/hardwareAuth';

export interface LanPrinterCandidate {
  ip: string;
  port: number;
  subnet: string;
  latencyMs: number;
}

function isPrivateLanIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return false;
  }
  if (parts[0] === 192 && parts[1] === 168) return true;
  if (parts[0] === 10) return true;
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
  return false;
}

function collectLocalLanSubnets(): { subnets: string[]; ownIps: Set<string> } {
  const ownIps = new Set<string>();
  const subnets: string[] = [];
  const interfaces = os.networkInterfaces();

  for (const entries of Object.values(interfaces)) {
    if (!entries) continue;
    for (const addr of entries) {
      if (addr.internal || addr.family !== 'IPv4') continue;
      if (!isPrivateLanIpv4(addr.address)) continue;
      ownIps.add(addr.address);
      const prefix = addr.address.split('.').slice(0, 3).join('.');
      if (!subnets.includes(prefix)) {
        subnets.push(prefix);
      }
    }
  }

  // Prioritize common 192.168.x.x cafe router subnets first, cap to 2 active adapters
  subnets.sort((a, b) => {
    const aHome = a.startsWith('192.168.') ? 0 : 1;
    const bHome = b.startsWith('192.168.') ? 0 : 1;
    return aHome - bHome;
  });

  return { subnets: subnets.slice(0, 2), ownIps };
}

function probePort(ip: string, port: number, timeoutMs: number = 380): Promise<number | null> {
  return new Promise((resolve) => {
    const started = Date.now();
    let settled = false;
    const socket = net.createConnection({ host: ip, port });

    const done = (latency: number | null) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(latency);
    };

    socket.setTimeout(timeoutMs);
    socket.on('connect', () => done(Math.max(1, Date.now() - started)));
    socket.on('timeout', () => done(null));
    socket.on('error', () => done(null));
  });
}

async function scanSubnetHosts(
  subnet: string,
  port: number,
  ownIps: Set<string>
): Promise<LanPrinterCandidate[]> {
  const candidates: string[] = [];
  for (let host = 1; host <= 254; host++) {
    const ip = `${subnet}.${host}`;
    if (!ownIps.has(ip)) candidates.push(ip);
  }

  const found: LanPrinterCandidate[] = [];
  const concurrency = 64;
  let index = 0;

  async function worker() {
    while (index < candidates.length) {
      const targetIp = candidates[index++];
      const latencyMs = await probePort(targetIp, port);
      if (latencyMs !== null) {
        found.push({
          ip: targetIp,
          port,
          subnet: `${subnet}.0/24`,
          latencyMs,
        });
      }
    }
  }

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return found;
}

export async function GET(req: NextRequest) {
  if (!(await authorizeHardwareRequest(req))) {
    return NextResponse.json({ success: false, printers: [], subnets: [], error: 'Unauthorized hardware scan request' }, { status: 401 });
  }
  try {
    const url = new URL(req.url);
    const portParam = Number(url.searchParams.get('port')) || 9100;
    const port = portParam > 0 && portParam <= 65535 ? portParam : 9100;

    const { subnets, ownIps } = collectLocalLanSubnets();
    if (subnets.length === 0) {
      return NextResponse.json({
        success: true,
        printers: [],
        subnets: [],
      });
    }

    const perSubnet = await Promise.all(
      subnets.map((subnet) => scanSubnetHosts(subnet, port, ownIps))
    );

    const printers = perSubnet
      .flat()
      .sort((a, b) => {
        const aLast = Number(a.ip.split('.')[3] || 0);
        const bLast = Number(b.ip.split('.')[3] || 0);
        return a.subnet.localeCompare(b.subnet) || aLast - bLast;
      });

    return NextResponse.json({
      success: true,
      printers,
      subnets: subnets.map((s) => `${s}.0/24`),
    });
  } catch (err: any) {
    console.error('[API Scan LAN] Error:', err);
    return NextResponse.json(
      { success: false, printers: [], subnets: [], error: err?.message || 'LAN scan failed' },
      { status: 500 }
    );
  }
}
