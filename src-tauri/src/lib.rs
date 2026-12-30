use serde_json::Value;

mod lan_sync_hub {
    use serde_json::Value;
    use std::collections::HashMap;
    use std::net::UdpSocket;
    use std::sync::{Arc, OnceLock};
    use std::time::{SystemTime, UNIX_EPOCH};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::{TcpListener, TcpStream};
    use tokio::sync::Mutex;

    pub const LAN_HUB_PORT: u16 = 3942;
    const MAX_ORDERS_PER_RESTAURANT: usize = 250;
    const STALE_TTL_MS: u64 = 12 * 60 * 60 * 1000;

    type StoreMap = HashMap<String, HashMap<String, Value>>;

    fn store() -> &'static Arc<Mutex<StoreMap>> {
        static STORE: OnceLock<Arc<Mutex<StoreMap>>> = OnceLock::new();
        STORE.get_or_init(|| Arc::new(Mutex::new(HashMap::new())))
    }

    fn now_ms() -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0)
    }

    pub fn get_primary_lan_ip() -> String {
        if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
            if sock.connect("8.8.8.8:80").is_ok() {
                if let Ok(addr) = sock.local_addr() {
                    let ip = addr.ip().to_string();
                    if !ip.starts_with("127.") && !ip.contains(':') {
                        return ip;
                    }
                }
            }
        }
        "127.0.0.1".to_string()
    }

    fn url_decode(raw: &str) -> String {
        let mut out = Vec::with_capacity(raw.len());
        let bytes = raw.as_bytes();
        let mut i = 0;
        while i < bytes.len() {
            if bytes[i] == b'%' && i + 2 < bytes.len() {
                if let Ok(hex) = u8::from_str_radix(&raw[i + 1..i + 3], 16) {
                    out.push(hex);
                    i += 3;
                    continue;
                }
            } else if bytes[i] == b'+' {
                out.push(b' ');
                i += 1;
                continue;
            }
            out.push(bytes[i]);
            i += 1;
        }
        String::from_utf8_lossy(&out).to_string()
    }

    fn parse_query(query: &str) -> HashMap<String, String> {
        let mut map = HashMap::new();
        for pair in query.split('&') {
            if pair.is_empty() {
                continue;
            }
            let mut parts = pair.splitn(2, '=');
            let k = url_decode(parts.next().unwrap_or(""));
            let v = url_decode(parts.next().unwrap_or(""));
            if !k.is_empty() {
                map.insert(k, v);
            }
        }
        map
    }

    async fn write_response(mut stream: TcpStream, status: &str, body: &str) {
        let resp = format!(
            "HTTP/1.1 {status}\r\n\
             Content-Type: application/json\r\n\
             Access-Control-Allow-Origin: *\r\n\
             Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n\
             Access-Control-Allow-Headers: Content-Type\r\n\
             Connection: close\r\n\
             Content-Length: {}\r\n\r\n{}",
            body.len(),
            body
        );
        let _ = stream.write_all(resp.as_bytes()).await;
    }

    async fn handle_client(mut stream: TcpStream) {
        let mut buf = Vec::with_capacity(4096);
        let mut tmp = [0u8; 4096];
        let mut header_end: Option<usize> = None;

        // Read HTTP headers (cap at 64 KB)
        while header_end.is_none() && buf.len() < 65536 {
            let n = match stream.read(&mut tmp).await {
                Ok(0) | Err(_) => return,
                Ok(n) => n,
            };
            buf.extend_from_slice(&tmp[..n]);
            if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                header_end = Some(pos + 4);
            }
        }

        let Some(hdr_end) = header_end else { return; };
        let hdr_str = String::from_utf8_lossy(&buf[..hdr_end]).to_string();
        let mut lines = hdr_str.lines();
        let req_line = lines.next().unwrap_or("");
        let mut req_parts = req_line.split_whitespace();
        let method = req_parts.next().unwrap_or("GET").to_uppercase();
        let target = req_parts.next().unwrap_or("/");

        if method == "OPTIONS" {
            let resp = "HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nConnection: close\r\nContent-Length: 0\r\n\r\n";
            let _ = stream.write_all(resp.as_bytes()).await;
            return;
        }

        let mut content_len: usize = 0;
        for line in lines {
            if let Some((k, v)) = line.split_once(':') {
                if k.trim().eq_ignore_ascii_case("content-length") {
                    content_len = v.trim().parse::<usize>().unwrap_or(0).min(2 * 1024 * 1024);
                }
            }
        }

        while buf.len() < hdr_end + content_len {
            let n = match stream.read(&mut tmp).await {
                Ok(0) | Err(_) => break,
                Ok(n) => n,
            };
            buf.extend_from_slice(&tmp[..n]);
        }

        let body_bytes = &buf[hdr_end..buf.len().min(hdr_end + content_len)];
        let (path, query_str) = target.split_once('?').unwrap_or((target, ""));

        if method == "GET" && path == "/api/lan-sync/ping" {
            let lan_ip = get_primary_lan_ip();
            let payload = serde_json::json!({
                "ok": true,
                "mode": "TAURI_EMBEDDED_LAN_HUB",
                "port": LAN_HUB_PORT,
                "lanIp": lan_ip,
                "url": format!("http://{}:{}", lan_ip, LAN_HUB_PORT),
                "serverTimeMs": now_ms(),
            });
            write_response(stream, "200 OK", &payload.to_string()).await;
            return;
        }

        if method == "GET" && path == "/api/lan-sync" {
            let params = parse_query(query_str);
            let restaurant_id = params.get("restaurantId").cloned().unwrap_or_default().trim().to_string();
            if restaurant_id.is_empty() {
                write_response(stream, "400 Bad Request", r#"{"error":"restaurantId required"}"#).await;
                return;
            }
            let since: u64 = params.get("since").and_then(|s| s.parse().ok()).unwrap_or(0);
            let now = now_ms();
            let cutoff = now.saturating_sub(STALE_TTL_MS);

            let mut guard = store().lock().await;
            let bucket = guard.entry(restaurant_id).or_default();
            bucket.retain(|_, ord| ord.get("updatedAtMs").and_then(|v| v.as_u64()).unwrap_or(0) >= cutoff);

            let mut orders: Vec<Value> = bucket
                .values()
                .filter(|ord| since == 0 || ord.get("updatedAtMs").and_then(|v| v.as_u64()).unwrap_or(0) > since)
                .cloned()
                .collect();
            orders.sort_by(|a, b| {
                let ta = a.get("updatedAtMs").and_then(|v| v.as_u64()).unwrap_or(0);
                let tb = b.get("updatedAtMs").and_then(|v| v.as_u64()).unwrap_or(0);
                tb.cmp(&ta)
            });

            let payload = serde_json::json!({
                "ok": true,
                "serverTimeMs": now,
                "orders": orders,
            });
            write_response(stream, "200 OK", &payload.to_string()).await;
            return;
        }

        if method == "POST" && path == "/api/lan-sync" {
            let parsed: Value = match serde_json::from_slice(body_bytes) {
                Ok(v) => v,
                Err(_) => {
                    write_response(stream, "400 Bad Request", r#"{"error":"Invalid JSON"}"#).await;
                    return;
                }
            };
            let restaurant_id = parsed["restaurantId"].as_str().unwrap_or("").trim().to_string();
            if restaurant_id.is_empty() {
                write_response(stream, "400 Bad Request", r#"{"error":"restaurantId required"}"#).await;
                return;
            }

            let incoming: Vec<Value> = if let Some(arr) = parsed["orders"].as_array() {
                arr.clone()
            } else if parsed["order"].is_object() {
                vec![parsed["order"].clone()]
            } else {
                Vec::new()
            };

            let now = now_ms();
            let cutoff = now.saturating_sub(STALE_TTL_MS);
            let mut merged_count = 0usize;

            let mut guard = store().lock().await;
            let bucket = guard.entry(restaurant_id).or_default();
            bucket.retain(|_, ord| ord.get("updatedAtMs").and_then(|v| v.as_u64()).unwrap_or(0) >= cutoff);

            for mut raw in incoming {
                let Some(id) = raw.get("id").and_then(|v| v.as_str()).map(|s| s.trim().to_string()) else {
                    continue;
                };
                if id.is_empty() {
                    continue;
                }
                let next_ts = raw.get("updatedAtMs").and_then(|v| v.as_u64()).unwrap_or(now);
                let existing_ts = bucket
                    .get(&id)
                    .and_then(|o| o.get("updatedAtMs").and_then(|v| v.as_u64()))
                    .unwrap_or(0);
                if !bucket.contains_key(&id) || next_ts >= existing_ts {
                    if let Some(obj) = raw.as_object_mut() {
                        obj.insert("updatedAtMs".to_string(), Value::from(next_ts));
                    }
                    bucket.insert(id, raw);
                    merged_count += 1;
                }
            }

            if bucket.len() > MAX_ORDERS_PER_RESTAURANT {
                let mut entries: Vec<(String, Value)> = bucket.drain().collect();
                entries.sort_by(|a, b| {
                    let ta = a.1.get("updatedAtMs").and_then(|v| v.as_u64()).unwrap_or(0);
                    let tb = b.1.get("updatedAtMs").and_then(|v| v.as_u64()).unwrap_or(0);
                    tb.cmp(&ta)
                });
                for (k, v) in entries.into_iter().take(MAX_ORDERS_PER_RESTAURANT) {
                    bucket.insert(k, v);
                }
            }

            let total_stored = bucket.len();
            let payload = serde_json::json!({
                "ok": true,
                "mergedCount": merged_count,
                "totalStored": total_stored,
                "serverTimeMs": now,
            });
            write_response(stream, "200 OK", &payload.to_string()).await;
            return;
        }

        write_response(stream, "404 Not Found", r#"{"error":"Not found"}"#).await;
    }

    pub async fn start_lan_sync_server() {
        let addr = format!("0.0.0.0:{}", LAN_HUB_PORT);
        match TcpListener::bind(&addr).await {
            Ok(listener) => {
                log::info!("TableTapy Embedded LAN Sync Hub listening on http://{}:{}", get_primary_lan_ip(), LAN_HUB_PORT);
                loop {
                    if let Ok((stream, _peer)) = listener.accept().await {
                        tokio::spawn(handle_client(stream));
                    }
                }
            }
            Err(err) => {
                log::warn!("Embedded LAN Sync Hub port {} unavailable ({})", LAN_HUB_PORT, err);
            }
        }
    }
}

#[cfg(target_os = "windows")]
mod winspool_raw {
    use std::ffi::c_void;
    use std::ptr::{null, null_mut};

    type HANDLE = *mut c_void;
    type BOOL = i32;
    type DWORD = u32;
    type LPCWSTR = *const u16;
    type LPWSTR = *mut u16;
    type LPBYTE = *const u8;

    const PRINTER_ENUM_LOCAL: DWORD = 0x00000002;
    const PRINTER_ENUM_CONNECTIONS: DWORD = 0x00000004;

    #[repr(C)]
    #[allow(non_snake_case)]
    struct DOC_INFO_1W {
        pDocName: LPWSTR,
        pOutputFile: LPWSTR,
        pDatatype: LPWSTR,
    }

    #[repr(C)]
    #[allow(non_snake_case)]
    struct PRINTER_INFO_4W {
        pPrinterName: LPWSTR,
        pServerName: LPWSTR,
        Attributes: DWORD,
    }

    #[link(name = "winspool")]
    extern "system" {
        fn EnumPrintersW(
            Flags: DWORD,
            Name: LPCWSTR,
            Level: DWORD,
            pPrinterEnum: *mut u8,
            cbBuf: DWORD,
            pcbNeeded: *mut DWORD,
            pcReturned: *mut DWORD,
        ) -> BOOL;
        fn OpenPrinterW(
            pPrinterName: LPCWSTR,
            phPrinter: *mut HANDLE,
            pDefault: *const c_void,
        ) -> BOOL;
        fn StartDocPrinterW(
            hPrinter: HANDLE,
            Level: DWORD,
            pDocInfo: *const DOC_INFO_1W,
        ) -> DWORD;
        fn StartPagePrinter(hPrinter: HANDLE) -> BOOL;
        fn WritePrinter(
            hPrinter: HANDLE,
            pBuf: LPBYTE,
            cbBuf: DWORD,
            pcWritten: *mut DWORD,
        ) -> BOOL;
        fn EndPagePrinter(hPrinter: HANDLE) -> BOOL;
        fn EndDocPrinter(hPrinter: HANDLE) -> BOOL;
        fn ClosePrinter(hPrinter: HANDLE) -> BOOL;
        fn GetDefaultPrinterW(pszBuffer: LPWSTR, pcchBuffer: *mut DWORD) -> BOOL;
    }

    unsafe fn utf16_ptr_to_string(ptr: LPWSTR) -> String {
        if ptr.is_null() {
            return String::new();
        }
        let mut len = 0usize;
        while *ptr.add(len) != 0 {
            len += 1;
        }
        String::from_utf16_lossy(std::slice::from_raw_parts(ptr, len))
    }

    pub fn enum_local_printers() -> Result<Vec<String>, String> {
        unsafe {
            let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
            let mut needed: DWORD = 0;
            let mut returned: DWORD = 0;
            let _ = EnumPrintersW(flags, null(), 4, null_mut(), 0, &mut needed, &mut returned);
            if needed == 0 {
                return Ok(Vec::new());
            }

            let mut buf: Vec<u8> = vec![0; needed as usize];
            if EnumPrintersW(
                flags,
                null(),
                4,
                buf.as_mut_ptr(),
                needed,
                &mut needed,
                &mut returned,
            ) == 0
            {
                return Err("EnumPrintersW failed".to_string());
            }

            let infos = std::slice::from_raw_parts(
                buf.as_ptr() as *const PRINTER_INFO_4W,
                returned as usize,
            );
            let mut printers = Vec::with_capacity(infos.len());
            for info in infos {
                let name = utf16_ptr_to_string(info.pPrinterName);
                let trimmed = name.trim().to_string();
                if !trimmed.is_empty() && !printers.contains(&trimmed) {
                    printers.push(trimmed);
                }
            }
            Ok(printers)
        }
    }

    pub fn is_virtual_printer_name(name: &str) -> bool {
        let lower = name.trim().to_lowercase();
        lower.contains("microsoft print to pdf")
            || lower.contains("microsoft xps document writer")
            || lower.contains("onenote")
            || lower.contains("send to onenote")
            || lower.contains("fax")
    }

    pub fn is_thermal_printer_hint(name: &str) -> bool {
        let l = name.trim().to_lowercase();
        let thermal_hints = [
            "epson", "tm-", "tvs", "rp", "rugtek", "bixolon", "xprinter", "pos",
            "thermal", "receipt", "80mm", "58mm", "bill", "kot", "star", "citizen",
            "everycom", "rongta", "goojprt", "retsol", "shreyans", "bluetooth",
        ];
        thermal_hints.iter().any(|h| l.contains(h))
    }

    pub fn normalize_printer_label(name: &str) -> String {
        let mut s = name.trim().to_lowercase();
        if let Some(idx) = s.rfind("(copy") {
            let tail = &s[idx..];
            if tail.ends_with(')') && tail[5..tail.len() - 1].trim().chars().all(|c| c.is_ascii_digit()) {
                s = s[..idx].trim().to_string();
            }
        }
        s.split_whitespace().collect::<Vec<_>>().join(" ")
    }

    pub fn pick_best_physical_printer(printers: &[String]) -> Option<String> {
        let mut physical: Vec<&String> = printers
            .iter()
            .filter(|p| !is_virtual_printer_name(p))
            .collect();
        if physical.is_empty() {
            return None;
        }
        physical.sort_by_key(|p| if is_thermal_printer_hint(p) { 0 } else { 1 });
        Some(physical[0].clone())
    }

    fn get_default_windows_printer() -> Option<String> {
        unsafe {
            let mut buf_len: DWORD = 0;
            let _ = GetDefaultPrinterW(null_mut(), &mut buf_len);
            if buf_len > 0 {
                let mut buf: Vec<u16> = vec![0; buf_len as usize];
                if GetDefaultPrinterW(buf.as_mut_ptr(), &mut buf_len) != 0 {
                    let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
                    let def = String::from_utf16_lossy(&buf[..len]).trim().to_string();
                    if !def.is_empty() {
                        return Some(def);
                    }
                }
            }
        }
        None
    }

    pub fn resolve_target_printer_from_list(
        printer_name: &str,
        installed: &[String],
        default_printer: Option<&str>,
    ) -> Result<String, String> {
        let trimmed = printer_name.trim();
        let physical: Vec<&String> = installed
            .iter()
            .filter(|p| !is_virtual_printer_name(p))
            .collect();

        if trimmed.is_empty() {
            if let Some(def) = default_printer {
                let d = def.trim();
                if !d.is_empty() && !is_virtual_printer_name(d) {
                    if installed.is_empty() || installed.iter().any(|p| p.eq_ignore_ascii_case(d)) {
                        return Ok(d.to_string());
                    }
                }
            }
            if let Some(best) = pick_best_physical_printer(installed) {
                return Ok(best);
            }
            return Err(
                "No physical printer found on Windows (only PDF/XPS virtual drivers). Plug in USB, power on the printer, install its Windows driver (or Generic / Text Only on USB001), then click Scan USB in Settings."
                    .to_string(),
            );
        }

        // 1. Exact case-insensitive match
        if let Some(exact) = installed.iter().find(|p| p.eq_ignore_ascii_case(trimmed)) {
            return Ok(exact.clone());
        }

        // 2. Normalized match (ignores Windows "(Copy N)" suffix after USB port changes)
        let norm_target = normalize_printer_label(trimmed);
        if !norm_target.is_empty() {
            if let Some(norm_match) = physical
                .iter()
                .find(|p| normalize_printer_label(p) == norm_target)
            {
                return Ok((*norm_match).clone());
            }

            // 3. Bidirectional partial match among non-virtual installed printers
            if let Some(partial) = physical.iter().find(|p| {
                let norm_p = normalize_printer_label(p);
                !norm_p.is_empty() && (norm_p.contains(&norm_target) || norm_target.contains(&norm_p))
            }) {
                return Ok((*partial).clone());
            }
        }

        // 4. Configured / cloud-synced printer name is not installed on this PC:
        //    safely fall back if only 1 physical printer OR only 1 thermal printer is present.
        if physical.is_empty() {
            return Err(format!(
                "Windows printer '{}' was not found and no physical USB printer driver is installed on this PC. Install the printer driver in Windows Printers & Scanners and click Scan USB in Settings.",
                trimmed
            ));
        }

        if physical.len() == 1 {
            return Ok(physical[0].clone());
        }

        let thermal_physical: Vec<&String> = physical
            .iter()
            .copied()
            .filter(|p| is_thermal_printer_hint(p))
            .collect();
        if thermal_physical.len() == 1 {
            return Ok(thermal_physical[0].clone());
        }

        if let Some(def) = default_printer {
            let d = def.trim();
            if !d.is_empty()
                && !is_virtual_printer_name(d)
                && is_thermal_printer_hint(d)
                && physical.iter().any(|p| p.eq_ignore_ascii_case(d))
            {
                return Ok(d.to_string());
            }
        }

        let available = physical
            .iter()
            .map(|p| p.as_str())
            .collect::<Vec<_>>()
            .join(", ");
        Err(format!(
            "Windows printer '{}' is not installed on this PC. Connected printers: {}. Open Settings -> Printers -> Scan USB to pick the right station.",
            trimmed, available
        ))
    }

    pub fn resolve_target_printer(printer_name: &str) -> Result<String, String> {
        let installed = enum_local_printers().unwrap_or_default();
        let default_printer = get_default_windows_printer();
        resolve_target_printer_from_list(printer_name, &installed, default_printer.as_deref())
    }

    pub fn print_raw_bytes(printer_name: &str, data: &[u8]) -> Result<(), String> {
        let target_printer = resolve_target_printer(printer_name)?;
        if is_virtual_printer_name(&target_printer) {
            return Err(format!(
                "'{}' is a Windows virtual PDF/XPS printer. Select your thermal POS printer in Settings -> POS & Hardware.",
                target_printer
            ));
        }

        unsafe {
            let mut printer_w: Vec<u16> = target_printer.encode_utf16().chain(std::iter::once(0)).collect();
            let mut h_printer: HANDLE = null_mut();

            if OpenPrinterW(printer_w.as_mut_ptr(), &mut h_printer, null()) == 0 {
                let os_err = std::io::Error::last_os_error();
                return Err(format!("Could not open Windows printer '{}': {}", target_printer, os_err));
            }

            let mut doc_name: Vec<u16> = "TableTapy Thermal Chit\0".encode_utf16().collect();
            let mut data_type: Vec<u16> = "RAW\0".encode_utf16().collect();

            let doc_info = DOC_INFO_1W {
                pDocName: doc_name.as_mut_ptr(),
                pOutputFile: null_mut(),
                pDatatype: data_type.as_mut_ptr(),
            };

            let doc_id = StartDocPrinterW(h_printer, 1, &doc_info);
            if doc_id == 0 {
                let os_err = std::io::Error::last_os_error();
                ClosePrinter(h_printer);
                return Err(format!("Windows spooler rejected RAW print job for '{}': {}", target_printer, os_err));
            }

            if StartPagePrinter(h_printer) == 0 {
                let os_err = std::io::Error::last_os_error();
                EndDocPrinter(h_printer);
                ClosePrinter(h_printer);
                return Err(format!("StartPagePrinter failed for '{}': {}", target_printer, os_err));
            }

            let mut written: DWORD = 0;
            let success = WritePrinter(
                h_printer,
                data.as_ptr(),
                data.len() as DWORD,
                &mut written,
            );
            let write_err = if success == 0 {
                Some(std::io::Error::last_os_error())
            } else {
                None
            };

            EndPagePrinter(h_printer);
            EndDocPrinter(h_printer);
            ClosePrinter(h_printer);

            if success == 0 || written != data.len() as DWORD {
                return Err(format!(
                    "WritePrinter failed for '{}' (wrote {} of {} bytes){}",
                    target_printer,
                    written,
                    data.len(),
                    write_err.map(|e| format!(": {}", e)).unwrap_or_default()
                ));
            }

            Ok(())
        }
    }

    pub fn print_gdi_via_powershell(
        printer_name: &str,
        plain_text: &str,
        paper_width: &str,
        copies: u32,
    ) -> Result<(), String> {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        let target_printer = resolve_target_printer(printer_name)?;
        if is_virtual_printer_name(&target_printer) {
            return Err(format!(
                "'{}' is a Windows virtual printer. Select your thermal printer in Settings -> POS & Hardware.",
                target_printer
            ));
        }

        let stamp = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let temp_dir = std::env::temp_dir();
        let txt_path = temp_dir.join(format!("tabletapy_gdi_{}.txt", stamp));
        let ps_path = temp_dir.join(format!("tabletapy_gdi_{}.ps1", stamp));

        std::fs::write(&txt_path, plain_text)
            .map_err(|e| format!("Failed writing GDI slip temp file: {}", e))?;

        let font_size = if paper_width.trim().eq_ignore_ascii_case("58MM") {
            "7.0"
        } else {
            "8.0"
        };

        let ps_script = format!(
            r#"param([string]$PrinterName, [string]$TextFile, [int]$Copies)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$lines = Get-Content -Path $TextFile -Encoding UTF8
for ($c = 0; $c -lt $Copies; $c++) {{
  $doc = New-Object System.Drawing.Printing.PrintDocument
  $doc.PrintController = New-Object System.Drawing.Printing.StandardPrintController
  $doc.OriginAtMargins = $false
  $doc.DefaultPageSettings.Margins = New-Object System.Drawing.Printing.Margins(0, 0, 2, 2)
  if ($PrinterName -and $PrinterName.Trim().Length -gt 0) {{
    $doc.PrinterSettings.PrinterName = $PrinterName.Trim()
  }}
  if (-not $doc.PrinterSettings.IsValid) {{
    throw "Windows printer '$PrinterName' is invalid or unavailable."
  }}
  $font = New-Object System.Drawing.Font("Consolas", {font_size})
  $script:lineIdx = 0
  $doc.add_PrintPage({{
    param($sender, $ev)
    $y = 4
    $lineHeight = $font.GetHeight($ev.Graphics) + 1
    $pageBottom = [Math]::Max(200, $ev.PageBounds.Height - 12)
    while ($script:lineIdx -lt $lines.Count) {{
      $ev.Graphics.DrawString($lines[$script:lineIdx], $font, [System.Drawing.Brushes]::Black, 2, $y)
      $y += $lineHeight
      $script:lineIdx++
      if ($y -gt $pageBottom -and $script:lineIdx -lt $lines.Count) {{
        $ev.HasMorePages = $true
        return
      }}
    }}
    $ev.HasMorePages = $false
  }})
  $doc.Print()
  $font.Dispose()
  $doc.Dispose()
}}
"#
        );

        if let Err(e) = std::fs::write(&ps_path, ps_script) {
            let _ = std::fs::remove_file(&txt_path);
            return Err(format!("Failed writing GDI print script: {}", e));
        }

        let copy_count = copies.clamp(1, 5);
        let output = std::process::Command::new("powershell")
            .args([
                "-NoLogo",
                "-NonInteractive",
                "-NoProfile",
                "-ExecutionPolicy",
                "Bypass",
                "-File",
                &ps_path.to_string_lossy(),
                "-PrinterName",
                &target_printer,
                "-TextFile",
                &txt_path.to_string_lossy(),
                "-Copies",
                &copy_count.to_string(),
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output();

        let _ = std::fs::remove_file(&txt_path);
        let _ = std::fs::remove_file(&ps_path);

        let out = output.map_err(|e| format!("Failed invoking Windows GDI printer helper: {}", e))?;
        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr);
            let stdout = String::from_utf8_lossy(&out.stdout);
            let msg = if !stderr.trim().is_empty() {
                stderr.trim().to_string()
            } else {
                stdout.trim().to_string()
            };
            return Err(format!(
                "Windows GDI print failed for '{}': {}",
                target_printer,
                msg
            ));
        }

        Ok(())
    }
}

#[cfg(target_os = "windows")]
mod win_serial {
    use std::ffi::c_void;
    use std::ptr::null_mut;

    type HANDLE = *mut c_void;
    type DWORD = u32;
    type BOOL = i32;
    type LPCWSTR = *const u16;
    type WORD = u16;
    type BYTE = u8;

    const GENERIC_WRITE: DWORD = 0x40000000;
    const OPEN_EXISTING: DWORD = 3;
    const INVALID_HANDLE_VALUE: isize = -1;

    #[repr(C)]
    #[derive(Default)]
    struct DCB {
        DCBlength: DWORD,
        BaudRate: DWORD,
        fBitFields: DWORD,
        wReserved: WORD,
        XonLim: WORD,
        XoffLim: WORD,
        ByteSize: BYTE,
        Parity: BYTE,
        StopBits: BYTE,
        XonChar: i8,
        XoffChar: i8,
        ErrorChar: i8,
        EofChar: i8,
        EvtChar: i8,
        wReserved1: WORD,
    }

    #[repr(C)]
    #[derive(Default)]
    struct COMMTIMEOUTS {
        ReadIntervalTimeout: DWORD,
        ReadTotalTimeoutMultiplier: DWORD,
        ReadTotalTimeoutConstant: DWORD,
        WriteTotalTimeoutMultiplier: DWORD,
        WriteTotalTimeoutConstant: DWORD,
    }

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateFileW(
            lpFileName: LPCWSTR,
            dwDesiredAccess: DWORD,
            dwShareMode: DWORD,
            lpSecurityAttributes: *const c_void,
            dwCreationDisposition: DWORD,
            dwFlagsAndAttributes: DWORD,
            hTemplateFile: HANDLE,
        ) -> HANDLE;
        fn GetCommState(hFile: HANDLE, lpDCB: *mut DCB) -> BOOL;
        fn SetCommState(hFile: HANDLE, lpDCB: *mut DCB) -> BOOL;
        fn SetCommTimeouts(hFile: HANDLE, lpCommTimeouts: *const COMMTIMEOUTS) -> BOOL;
        fn WriteFile(
            hFile: HANDLE,
            lpBuffer: *const u8,
            nNumberOfBytesToWrite: DWORD,
            lpNumberOfBytesWritten: *mut DWORD,
            lpOverlapped: *mut c_void,
        ) -> BOOL;
        fn FlushFileBuffers(hFile: HANDLE) -> BOOL;
        fn CloseHandle(hObject: HANDLE) -> BOOL;
    }

    #[derive(serde::Serialize, Clone)]
    #[serde(rename_all = "camelCase")]
    pub struct SerialPortEntry {
        pub port: String,
        pub label: String,
    }

    pub fn list_serial_ports() -> Vec<SerialPortEntry> {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;

        let out = match std::process::Command::new("reg")
            .args(["query", r"HKLM\HARDWARE\DEVICEMAP\SERIALCOMM"])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            Ok(o) => o,
            Err(_) => return Vec::new(),
        };

        let text = String::from_utf8_lossy(&out.stdout);
        let mut results: Vec<SerialPortEntry> = Vec::new();
        for line in text.lines() {
            let trimmed = line.trim();
            if !trimmed.contains("REG_SZ") {
                continue;
            }
            let parts: Vec<&str> = trimmed.split("REG_SZ").collect();
            if parts.len() != 2 {
                continue;
            }
            let dev_key = parts[0].trim();
            let port = parts[1].trim().to_uppercase();
            if !port.starts_with("COM") {
                continue;
            }
            let kind = if dev_key.to_lowercase().contains("bth") || dev_key.to_lowercase().contains("rfcomm") {
                "Bluetooth Serial"
            } else if dev_key.to_lowercase().contains("usb")
                || dev_key.to_lowercase().contains("vcp")
                || dev_key.to_lowercase().contains("prolific")
                || dev_key.to_lowercase().contains("silab")
                || dev_key.to_lowercase().contains("ch34")
                || dev_key.to_lowercase().contains("ftdi")
                || dev_key.to_lowercase().contains("cdc")
            {
                "USB Serial"
            } else {
                "Serial Port"
            };
            if !results.iter().any(|r| r.port == port) {
                results.push(SerialPortEntry {
                    label: format!("{} ({})", port, kind),
                    port,
                });
            }
        }
        results.sort_by(|a, b| a.port.cmp(&b.port));
        results
    }

    pub fn print_serial_bytes(port_name: &str, baud_rate: u32, data: &[u8]) -> Result<(), String> {
        let clean_port = port_name.trim().to_uppercase();
        if !clean_port.starts_with("COM") || clean_port.len() > 10 {
            return Err(format!("Invalid COM serial port '{}'. Pick a valid COM port like COM3 or COM4.", port_name));
        }

        let unc_path = format!(r"\\.\{}", clean_port);
        let wide: Vec<u16> = unc_path.encode_utf16().chain(std::iter::once(0)).collect();

        unsafe {
            let h = CreateFileW(
                wide.as_ptr(),
                GENERIC_WRITE,
                0,
                std::ptr::null(),
                OPEN_EXISTING,
                0,
                null_mut(),
            );
            if h as isize == INVALID_HANDLE_VALUE || h.is_null() {
                let err = std::io::Error::last_os_error();
                return Err(format!(
                    "Could not open Bluetooth/Serial printer on {}: {}. Make sure the printer is paired, powered ON, and not open in another app.",
                    clean_port, err
                ));
            }

            let mut dcb = DCB {
                DCBlength: std::mem::size_of::<DCB>() as DWORD,
                ..Default::default()
            };
            if GetCommState(h, &mut dcb) != 0 {
                dcb.BaudRate = if baud_rate > 0 { baud_rate } else { 9600 };
                dcb.ByteSize = 8;
                dcb.Parity = 0;
                dcb.StopBits = 0;
                let _ = SetCommState(h, &mut dcb);
            }

            let timeouts = COMMTIMEOUTS {
                ReadIntervalTimeout: 50,
                ReadTotalTimeoutMultiplier: 0,
                ReadTotalTimeoutConstant: 500,
                WriteTotalTimeoutMultiplier: 20,
                WriteTotalTimeoutConstant: 3500,
            };
            let _ = SetCommTimeouts(h, &timeouts);

            let mut written: DWORD = 0;
            let ok = WriteFile(h, data.as_ptr(), data.len() as DWORD, &mut written, null_mut());
            let write_err = if ok == 0 {
                Some(std::io::Error::last_os_error())
            } else {
                None
            };
            let _ = FlushFileBuffers(h);
            CloseHandle(h);

            if ok == 0 || written != data.len() as DWORD {
                return Err(format!(
                    "Serial Bluetooth write failed on {} (wrote {} of {} bytes){}",
                    clean_port,
                    written,
                    data.len(),
                    write_err.map(|e| format!(": {}", e)).unwrap_or_default()
                ));
            }
            Ok(())
        }
    }
}

pub mod commands {
    use super::*;

    fn repeat_escpos_copies(data: &[u8], copies: u32) -> Vec<u8> {
        let count = copies.clamp(1, 5) as usize;
        if count == 1 {
            return data.to_vec();
        }
        let mut combined = Vec::with_capacity(data.len() * count);
        for _ in 0..count {
            combined.extend_from_slice(data);
        }
        combined
    }

    /// Enumerate installed Windows printers natively via Win32 WinSpool (< 2ms, zero PowerShell spawn)
    #[tauri::command]
    pub async fn list_printers() -> Result<Vec<String>, String> {
        #[cfg(target_os = "windows")]
        {
            tokio::task::spawn_blocking(|| winspool_raw::enum_local_printers())
                .await
                .map_err(|e| format!("Printer enumeration task failed: {}", e))?
        }

        #[cfg(not(target_os = "windows"))]
        {
            tokio::task::spawn_blocking(|| {
                let output = std::process::Command::new("lpstat")
                    .arg("-a")
                    .output()
                    .map_err(|e| format!("Failed to query CUPS printers via lpstat: {}", e))?;
                let stdout = String::from_utf8_lossy(&output.stdout);
                let mut names: Vec<String> = Vec::new();
                for line in stdout.lines() {
                    if let Some(first) = line.split_whitespace().next() {
                        let clean = first.trim();
                        if !clean.is_empty() && !names.iter().any(|x| x == clean) {
                            names.push(clean.to_string());
                        }
                    }
                }
                Ok(names)
            })
            .await
            .map_err(|e| format!("Printer enumeration task failed: {}", e))?
        }
    }

    /// Send raw ESC/POS byte array directly to a printer using Windows spooler winspool.drv API (Non-blocking, RAW binary)
    #[tauri::command]
    pub async fn print_raw_escpos(
        printer_name: String,
        data: Vec<u8>,
        copies: Option<u32>,
    ) -> Result<bool, String> {
        #[cfg(target_os = "windows")]
        {
            let payload = repeat_escpos_copies(&data, copies.unwrap_or(1));
            tokio::task::spawn_blocking(move || {
                winspool_raw::print_raw_bytes(&printer_name, &payload).map(|_| true)
            })
            .await
            .map_err(|e| format!("Print task failed: {}", e))?
        }

        #[cfg(not(target_os = "windows"))]
        {
            let payload = repeat_escpos_copies(&data, copies.unwrap_or(1));
            tokio::task::spawn_blocking(move || {
                use std::io::Write;
                use std::process::{Command, Stdio};

                let mut cmd = Command::new("lp");
                cmd.arg("-o").arg("raw");
                let trimmed = printer_name.trim();
                if !trimmed.is_empty() {
                    cmd.arg("-d").arg(trimmed);
                }
                cmd.arg("-");
                cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());

                let mut child = cmd
                    .spawn()
                    .map_err(|e| format!("Failed to spawn CUPS lp command: {}", e))?;

                if let Some(mut stdin) = child.stdin.take() {
                    stdin
                        .write_all(&payload)
                        .map_err(|e| format!("Failed to write ESC/POS bytes to CUPS lp: {}", e))?;
                }

                let out = child
                    .wait_with_output()
                    .map_err(|e| format!("Failed waiting on CUPS lp: {}", e))?;

                if !out.status.success() {
                    let err_txt = String::from_utf8_lossy(&out.stderr);
                    return Err(format!("CUPS raw print failed: {}", err_txt.trim()));
                }
                Ok(true)
            })
            .await
            .map_err(|e| format!("CUPS print task failed: {}", e))?
        }
    }

    /// Send raw ESC/POS bytes over TCP Socket directly to a Kitchen KOT Network Ethernet/LAN printer (Non-blocking)
    #[tauri::command]
    pub async fn print_network_escpos(
        ip: String,
        port: u16,
        data: Vec<u8>,
        copies: Option<u32>,
    ) -> Result<bool, String> {
        let payload = repeat_escpos_copies(&data, copies.unwrap_or(1));
        tokio::task::spawn_blocking(move || {
            use std::io::Write;
            use std::net::{TcpStream, ToSocketAddrs};
            use std::time::Duration;

            let port = if port == 0 { 9100 } else { port };
            let addr_str = format!("{}:{}", ip.trim(), port);
            let mut addrs = addr_str
                .to_socket_addrs()
                .map_err(|e| format!("Could not resolve printer address ({}): {}", addr_str, e))?;
            let socket_addr = addrs
                .next()
                .ok_or_else(|| format!("No socket address resolved for {}", addr_str))?;

            let timeout = Duration::from_millis(3500);
            let mut stream = TcpStream::connect_timeout(&socket_addr, timeout)
                .map_err(|e| format!("Could not reach LAN printer at {}: {}", addr_str, e))?;

            let _ = stream.set_nodelay(true);
            stream
                .set_write_timeout(Some(Duration::from_millis(3500)))
                .map_err(|e| format!("Failed to set socket timeout: {}", e))?;

            stream
                .write_all(&payload)
                .map_err(|e| format!("Failed to send ESC/POS to printer: {}", e))?;

            stream
                .flush()
                .map_err(|e| format!("Failed to flush printer socket stream: {}", e))?;

            let _ = stream.shutdown(std::net::Shutdown::Write);

            Ok(true)
        })
        .await
        .map_err(|e| format!("Network print task failed: {}", e))?
    }

    /// Test / Ping network printer connectivity on Port 9100 (Non-blocking)
    #[tauri::command]
    pub async fn test_network_printer(ip: String, port: u16) -> Result<bool, String> {
        tokio::task::spawn_blocking(move || {
            use std::net::{TcpStream, ToSocketAddrs};
            use std::time::Duration;

            let port = if port == 0 { 9100 } else { port };
            let addr_str = format!("{}:{}", ip.trim(), port);
            let mut addrs = addr_str
                .to_socket_addrs()
                .map_err(|e| format!("Could not resolve printer address ({}): {}", addr_str, e))?;
            let socket_addr = addrs
                .next()
                .ok_or_else(|| format!("No socket address resolved for {}", addr_str))?;

            let timeout = Duration::from_millis(2500);
            TcpStream::connect_timeout(&socket_addr, timeout)
                .map(|_| true)
                .map_err(|e| format!("Printer at {} is unreachable: {}", addr_str, e))
        })
        .await
        .map_err(|e| format!("Printer ping task failed: {}", e))?
    }

    #[derive(serde::Serialize, Clone)]
    #[serde(rename_all = "camelCase")]
    pub struct LanPrinterCandidate {
        pub ip: String,
        pub port: u16,
        pub subnet: String,
        pub latency_ms: u64,
    }

    #[derive(serde::Serialize)]
    #[serde(rename_all = "camelCase")]
    pub struct LanScanResult {
        pub printers: Vec<LanPrinterCandidate>,
        pub subnets: Vec<String>,
    }

    fn is_private_lan_ipv4(ip: std::net::Ipv4Addr) -> bool {
        let [a, b, _, _] = ip.octets();
        a == 192 && b == 168 || a == 10 || (a == 172 && (16..=31).contains(&b))
    }

    fn detect_local_lan_subnets() -> (Vec<[u8; 3]>, std::collections::HashSet<std::net::Ipv4Addr>) {
        use std::collections::HashSet;
        use std::net::{IpAddr, Ipv4Addr, UdpSocket};

        let mut own_ips: HashSet<Ipv4Addr> = HashSet::new();

        // 1. Cross-platform UDP outbound route probes (zero packets leave the host)
        for target in [
            "192.168.255.254:80",
            "10.255.255.254:80",
            "172.16.255.254:80",
            "1.1.1.1:80",
        ] {
            if let Ok(sock) = UdpSocket::bind("0.0.0.0:0") {
                if sock.connect(target).is_ok() {
                    if let Ok(local) = sock.local_addr() {
                        if let IpAddr::V4(v4) = local.ip() {
                            if is_private_lan_ipv4(v4) {
                                own_ips.insert(v4);
                            }
                        }
                    }
                }
            }
        }

        // 2. On Windows, also inspect ipconfig silently to catch all active Ethernet/Wi-Fi adapters
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x08000000;
            if let Ok(output) = std::process::Command::new("ipconfig")
                .creation_flags(CREATE_NO_WINDOW)
                .output()
            {
                let text = String::from_utf8_lossy(&output.stdout);
                for line in text.lines() {
                    if line.contains("IPv4") {
                        if let Some(raw_ip) = line.split(':').nth(1) {
                            let cleaned = raw_ip.split('(').next().unwrap_or("").trim();
                            if let Ok(v4) = cleaned.parse::<Ipv4Addr>() {
                                if is_private_lan_ipv4(v4) {
                                    own_ips.insert(v4);
                                }
                            }
                        }
                    }
                }
            }
        }

        let mut prefixes: Vec<[u8; 3]> = Vec::new();
        for ip in &own_ips {
            let o = ip.octets();
            // Skip link-local 169.254.x.x and VirtualBox host-only 192.168.56.x
            if (o[0] == 169 && o[1] == 254) || (o[0] == 192 && o[1] == 168 && o[2] == 56) {
                continue;
            }
            let prefix = [o[0], o[1], o[2]];
            if !prefixes.contains(&prefix) {
                prefixes.push(prefix);
            }
        }

        prefixes.sort_by_key(|p| {
            if p[0] == 192 && p[1] == 168 && (p[2] == 0 || p[2] == 1 || p[2] == 29 || p[2] == 100) {
                0
            } else if p[0] == 192 && p[1] == 168 {
                1
            } else if p[0] == 10 {
                2
            } else {
                3
            }
        });
        prefixes.truncate(4);
        (prefixes, own_ips)
    }

    /// Scan local /24 subnets concurrently for thermal printers listening on Port 9100 (non-blocking)
    #[tauri::command]
    pub async fn scan_lan_printers(port: Option<u16>) -> Result<LanScanResult, String> {
        let target_port = match port.unwrap_or(9100) {
            0 => 9100,
            p => p,
        };

        let (prefixes, own_ips) = tokio::task::spawn_blocking(detect_local_lan_subnets)
            .await
            .map_err(|e| format!("Subnet detection failed: {}", e))?;

        if prefixes.is_empty() {
            return Ok(LanScanResult {
                printers: Vec::new(),
                subnets: Vec::new(),
            });
        }

        let subnets: Vec<String> = prefixes
            .iter()
            .map(|p| format!("{}.{}.{}.0/24", p[0], p[1], p[2]))
            .collect();

        let semaphore = std::sync::Arc::new(tokio::sync::Semaphore::new(64));
        let mut handles = Vec::new();

        for prefix in prefixes {
            let subnet_label = format!("{}.{}.{}.0/24", prefix[0], prefix[1], prefix[2]);
            for host in 1u8..=254u8 {
                let ip = std::net::Ipv4Addr::new(prefix[0], prefix[1], prefix[2], host);
                if own_ips.contains(&ip) {
                    continue;
                }
                let sem = semaphore.clone();
                let subnet_str = subnet_label.clone();
                handles.push(tokio::spawn(async move {
                    let _permit = sem.acquire_owned().await.ok()?;
                    let addr = std::net::SocketAddr::new(std::net::IpAddr::V4(ip), target_port);
                    let started = std::time::Instant::now();
                    let res = tokio::time::timeout(
                        std::time::Duration::from_millis(380),
                        tokio::net::TcpStream::connect(addr),
                    )
                    .await;

                    if let Ok(Ok(_stream)) = res {
                        Some(LanPrinterCandidate {
                            ip: ip.to_string(),
                            port: target_port,
                            subnet: subnet_str,
                            latency_ms: started.elapsed().as_millis().max(1) as u64,
                        })
                    } else {
                        None
                    }
                }));
            }
        }

        let mut printers = Vec::new();
        for handle in handles {
            if let Ok(Some(candidate)) = handle.await {
                printers.push(candidate);
            }
        }

        printers.sort_by(|a, b| {
            let a_oct: u8 = a.ip.split('.').nth(3).and_then(|s| s.parse().ok()).unwrap_or(0);
            let b_oct: u8 = b.ip.split('.').nth(3).and_then(|s| s.parse().ok()).unwrap_or(0);
            a.subnet.cmp(&b.subnet).then(a_oct.cmp(&b_oct))
        });

        Ok(LanScanResult { printers, subnets })
    }

    /// Convert arbitrary UTF-8 string cleanly into ESC/POS-safe ASCII bytes (prevents garbled bytes or slice panics)
    fn sanitize_escpos_text(input: &str) -> String {
        let mut out = String::with_capacity(input.len());
        for ch in input.chars() {
            match ch {
                '₹' => out.push_str("Rs. "),
                '—' | '–' | '−' => out.push('-'),
                '•' | '·' => out.push('*'),
                '×' => out.push('x'),
                '’' | '‘' => out.push('\''),
                '“' | '”' => out.push('"'),
                '\n' | '\r' | '\t' => out.push(ch),
                c if c.is_ascii() && (c as u32) >= 0x20 && (c as u32) <= 0x7E => out.push(c),
                c if (c as u32) < 0x20 => {}
                _ => out.push('?'),
            }
        }
        out
    }

    /// Safely truncate text by character count without ever panicking on UTF-8 boundaries
    fn truncate_escpos(input: &str, max_chars: usize) -> String {
        let clean = sanitize_escpos_text(input);
        clean.chars().take(max_chars).collect()
    }

    /// Build ESC/POS bytes from structured chit data
    pub fn build_escpos_buffer(chit_json: &str) -> Result<Vec<u8>, String> {
        let parsed: Value = serde_json::from_str(chit_json).map_err(|e| e.to_string())?;
        let mut buffer: Vec<u8> = Vec::new();

        // 1. ESC @ -> Initialize printer
        buffer.extend_from_slice(&[0x1B, 0x40]);

        let chit_type = parsed["type"].as_str().unwrap_or("BILL").to_uppercase();
        let is_58mm = parsed["paperWidth"].as_str().unwrap_or("80MM").eq_ignore_ascii_case("58MM");
        let dash_line = if is_58mm {
            "--------------------------------\n"
        } else {
            "------------------------------------------\n"
        };
        let eq_line = if is_58mm {
            "================================\n"
        } else {
            "==========================================\n"
        };

        if chit_type == "KOT" {
            // ─────────────────────────────────────────────────────────────
            // KITCHEN ORDER TICKET (KOT) LAYOUT (HIGH VISIBILITY FOR CHEF)
            // ─────────────────────────────────────────────────────────────
            let kot_title = parsed["title"]
                .as_str()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or("*** KITCHEN ORDER (KOT) ***");

            // Center Align (ESC a 1)
            buffer.extend_from_slice(&[0x1B, 0x61, 0x01]);
            buffer.extend_from_slice(&[0x1B, 0x45, 0x01]); // Bold ON
            buffer.extend_from_slice(&[0x1D, 0x21, 0x01]); // Double height (fits cleanly on 80mm & 58mm)
            buffer.extend_from_slice(format!("{}\n", sanitize_escpos_text(kot_title)).as_bytes());
            buffer.extend_from_slice(&[0x1D, 0x21, 0x00]); // Normal size
            buffer.extend_from_slice(&[0x1B, 0x45, 0x00]); // Bold OFF

            // Left Align (ESC a 0)
            buffer.extend_from_slice(&[0x1B, 0x61, 0x00]);
            buffer.extend_from_slice(dash_line.as_bytes());

            // Large Table Identifier (Chefs must see this across kitchen)
            if let Some(table) = parsed["tableName"].as_str() {
                buffer.extend_from_slice(&[0x1B, 0x45, 0x01]); // Bold ON
                buffer.extend_from_slice(&[0x1D, 0x21, 0x11]); // Double size
                buffer.extend_from_slice(format!("TABLE: {}\n", sanitize_escpos_text(table)).as_bytes());
                buffer.extend_from_slice(&[0x1D, 0x21, 0x00]);
                buffer.extend_from_slice(&[0x1B, 0x45, 0x00]);
            }

            if let Some(order_num) = parsed["orderNumber"].as_str() {
                buffer.extend_from_slice(format!("ROUND / TOKEN: #{}\n", sanitize_escpos_text(order_num)).as_bytes());
            } else if let Some(order_num_int) = parsed["orderNumber"].as_i64() {
                buffer.extend_from_slice(format!("ROUND / TOKEN: #{}\n", order_num_int).as_bytes());
            }

            if let Some(order_type) = parsed["orderType"].as_str() {
                buffer.extend_from_slice(format!("TYPE: {}\n", sanitize_escpos_text(order_type)).as_bytes());
            }

            if let Some(server) = parsed["serverName"].as_str() {
                if !server.is_empty() {
                    buffer.extend_from_slice(format!("CAPTAIN: {}\n", sanitize_escpos_text(server)).as_bytes());
                }
            }

            if let Some(time) = parsed["timestamp"].as_str() {
                buffer.extend_from_slice(format!("TIME: {}\n", sanitize_escpos_text(time)).as_bytes());
            }

            buffer.extend_from_slice(eq_line.as_bytes());
            if is_58mm {
                buffer.extend_from_slice(format!("{:<24} {:>7}\n", "ITEM", "QTY").as_bytes());
            } else {
                buffer.extend_from_slice(format!("{:<32} {:>8}\n", "ITEM", "QTY").as_bytes());
            }
            buffer.extend_from_slice(eq_line.as_bytes());

            let kot_name_width = if is_58mm { 24 } else { 32 };
            let kot_qty_width = if is_58mm { 7 } else { 8 };

            if let Some(items) = parsed["items"].as_array() {
                for item in items {
                    let name = item["name"].as_str().unwrap_or("Item");
                    let qty = item["quantity"].as_i64().unwrap_or(1);

                    // Bold & Double Height Item Name + Large Quantity
                    buffer.extend_from_slice(&[0x1B, 0x45, 0x01]);
                    buffer.extend_from_slice(&[0x1D, 0x21, 0x01]); // Double height
                    let truncated_name = truncate_escpos(name, kot_name_width);
                    buffer.extend_from_slice(format!("{:<width$} {:>qwidth$}\n", truncated_name, qty, width = kot_name_width, qwidth = kot_qty_width).as_bytes());
                    buffer.extend_from_slice(&[0x1D, 0x21, 0x00]);
                    buffer.extend_from_slice(&[0x1B, 0x45, 0x00]);

                    if let Some(variant) = item["variant"].as_str() {
                        if !variant.is_empty() {
                            buffer.extend_from_slice(format!("   Variant: {}\n", sanitize_escpos_text(variant)).as_bytes());
                        }
                    }

                    if let Some(notes) = item["notes"].as_str() {
                        if !notes.is_empty() {
                            buffer.extend_from_slice(&[0x1B, 0x45, 0x01]);
                            buffer.extend_from_slice(format!("   >> NOTE: {}\n", sanitize_escpos_text(notes)).as_bytes());
                            buffer.extend_from_slice(&[0x1B, 0x45, 0x00]);
                        }
                    }
                }
            }

            buffer.extend_from_slice(dash_line.as_bytes());
            if let Some(cust) = parsed["customerName"].as_str() {
                if !cust.is_empty() {
                    buffer.extend_from_slice(format!("Guest: {}\n", sanitize_escpos_text(cust)).as_bytes());
                }
            }

            buffer.extend_from_slice(b"\n\n\n");
            // Paper Cut (GS V 65 0)
            buffer.extend_from_slice(&[0x1D, 0x56, 0x41, 0x00]);
            // Buzzer / Acoustic Alarm (ESC B 3 2)
            buffer.extend_from_slice(&[0x1B, 0x42, 0x03, 0x02]);

        } else {
            // ─────────────────────────────────────────────────────────────
            // CUSTOMER BILL / RECEIPT / TOKEN LAYOUT
            // ─────────────────────────────────────────────────────────────
            // Center Align (ESC a 1)
            buffer.extend_from_slice(&[0x1B, 0x61, 0x01]);

            // Bold & Double Size Header
            buffer.extend_from_slice(&[0x1B, 0x45, 0x01]);
            buffer.extend_from_slice(&[0x1D, 0x21, 0x11]);
            let rest_name = parsed["restaurantName"].as_str().unwrap_or("TABLETAPY");
            buffer.extend_from_slice(sanitize_escpos_text(rest_name).as_bytes());
            buffer.push(b'\n');

            // Normal size
            buffer.extend_from_slice(&[0x1D, 0x21, 0x00]);
            buffer.extend_from_slice(&[0x1B, 0x45, 0x00]);

            if let Some(addr) = parsed["restaurantAddress"].as_str() {
                if !addr.is_empty() {
                    buffer.extend_from_slice(sanitize_escpos_text(addr).as_bytes());
                    buffer.push(b'\n');
                }
            }

            if let Some(phone) = parsed["restaurantPhone"].as_str() {
                if !phone.is_empty() {
                    buffer.extend_from_slice(format!("Ph: {}\n", sanitize_escpos_text(phone)).as_bytes());
                }
            }

            if let Some(gstin) = parsed["gstin"].as_str() {
                if !gstin.is_empty() {
                    buffer.extend_from_slice(format!("GSTIN: {}\n", sanitize_escpos_text(gstin)).as_bytes());
                }
            }

            if let Some(fssai) = parsed["fssai"].as_str() {
                if !fssai.is_empty() {
                    buffer.extend_from_slice(format!("FSSAI: {}\n", sanitize_escpos_text(fssai)).as_bytes());
                }
            }

            buffer.extend_from_slice(dash_line.as_bytes());

            let title = parsed["title"].as_str().unwrap_or(if chit_type == "TOKEN" { "TOKEN RECEIPT" } else { "TAX INVOICE" });
            buffer.extend_from_slice(&[0x1B, 0x45, 0x01]);
            buffer.extend_from_slice(format!("*** {} ***\n", sanitize_escpos_text(title)).as_bytes());
            buffer.extend_from_slice(&[0x1B, 0x45, 0x00]);

            // Left Align
            buffer.extend_from_slice(&[0x1B, 0x61, 0x00]);

            if let Some(table) = parsed["tableName"].as_str() {
                buffer.extend_from_slice(&[0x1B, 0x45, 0x01]);
                buffer.extend_from_slice(format!("TABLE: {}\n", sanitize_escpos_text(table)).as_bytes());
                buffer.extend_from_slice(&[0x1B, 0x45, 0x00]);
            }

            if let Some(order_num) = parsed["orderNumber"].as_str() {
                buffer.extend_from_slice(format!("TOKEN / INVOICE: #{}\n", sanitize_escpos_text(order_num)).as_bytes());
            } else if let Some(order_num_int) = parsed["orderNumber"].as_i64() {
                buffer.extend_from_slice(format!("TOKEN / INVOICE: #{}\n", order_num_int).as_bytes());
            }

            if let Some(server) = parsed["serverName"].as_str() {
                if !server.is_empty() {
                    buffer.extend_from_slice(format!("Server: {}\n", sanitize_escpos_text(server)).as_bytes());
                }
            }

            if let Some(time) = parsed["timestamp"].as_str() {
                buffer.extend_from_slice(format!("Date & Time: {}\n", sanitize_escpos_text(time)).as_bytes());
            }

            buffer.extend_from_slice(dash_line.as_bytes());
            let bill_name_width = if is_58mm { 15 } else { 24 };
            let bill_qty_width = 4;
            let bill_amt_width = if is_58mm { 11 } else { 12 };
            buffer.extend_from_slice(
                format!("{:<nw$} {:>qw$} {:>aw$}\n", "ITEM", "QTY", "AMOUNT", nw = bill_name_width, qw = bill_qty_width, aw = bill_amt_width).as_bytes()
            );
            buffer.extend_from_slice(dash_line.as_bytes());

            if let Some(items) = parsed["items"].as_array() {
                for item in items {
                    let name = item["name"].as_str().unwrap_or("Item");
                    let qty = item["quantity"].as_i64().unwrap_or(1);
                    let total = item["total"].as_f64().unwrap_or_else(|| {
                        let price = item["price"].as_f64().unwrap_or(0.0);
                        price * (qty as f64)
                    });

                    let truncated_name = truncate_escpos(name, bill_name_width);
                    buffer.extend_from_slice(
                        format!("{:<nw$} {:>qw$} {:>aw$.2}\n", truncated_name, qty, total, nw = bill_name_width, qw = bill_qty_width, aw = bill_amt_width).as_bytes(),
                    );
                }
            }

            buffer.extend_from_slice(dash_line.as_bytes());

            // Right Align for Subtotal / Taxes / Grand Total
            buffer.extend_from_slice(&[0x1B, 0x61, 0x02]);

            if let Some(subtotal) = parsed["subtotal"].as_f64() {
                buffer.extend_from_slice(format!("Subtotal: Rs {:.2}\n", subtotal).as_bytes());
            }

            if let Some(pack) = parsed["packagingCharge"].as_f64() {
                if pack > 0.0 {
                    buffer.extend_from_slice(format!("Packaging: Rs {:.2}\n", pack).as_bytes());
                }
            }

            if let Some(serv) = parsed["serviceCharge"].as_f64() {
                if serv > 0.0 {
                    buffer.extend_from_slice(format!("Service Charge: Rs {:.2}\n", serv).as_bytes());
                }
            }

            if let Some(disc) = parsed["discount"].as_f64() {
                if disc > 0.0 {
                    buffer.extend_from_slice(format!("Discount: -Rs {:.2}\n", disc).as_bytes());
                }
            }

            if let Some(cgst) = parsed["cgst"].as_f64() {
                if cgst > 0.0 {
                    buffer.extend_from_slice(format!("CGST: Rs {:.2}\n", cgst).as_bytes());
                }
            }

            if let Some(sgst) = parsed["sgst"].as_f64() {
                if sgst > 0.0 {
                    buffer.extend_from_slice(format!("SGST: Rs {:.2}\n", sgst).as_bytes());
                }
            }

            if let Some(gst) = parsed["totalGst"].as_f64() {
                if gst > 0.0 && parsed["cgst"].is_null() {
                    buffer.extend_from_slice(format!("GST: Rs {:.2}\n", gst).as_bytes());
                }
            }

            if let Some(grand) = parsed["grandTotal"].as_f64() {
                buffer.extend_from_slice(&[0x1B, 0x45, 0x01]);
                buffer.extend_from_slice(&[0x1D, 0x21, 0x01]);
                buffer.extend_from_slice(format!("GRAND TOTAL: Rs {:.2}\n", grand).as_bytes());
                buffer.extend_from_slice(&[0x1D, 0x21, 0x00]);
                buffer.extend_from_slice(&[0x1B, 0x45, 0x00]);
            }

            if let Some(mode) = parsed["paymentMode"].as_str() {
                if !mode.is_empty() {
                    buffer.extend_from_slice(format!("Payment Mode: {}\n", sanitize_escpos_text(mode)).as_bytes());
                }
            }

            if let Some(received) = parsed["amountReceived"].as_f64() {
                if received > 0.0 {
                    buffer.extend_from_slice(format!("Cash Tendered: Rs {:.2}\n", received).as_bytes());
                }
            }
            if let Some(change) = parsed["changeDue"].as_f64() {
                if change > 0.0 {
                    buffer.extend_from_slice(format!("Change Returned: Rs {:.2}\n", change).as_bytes());
                }
            }

            // Center Align for Footer
            buffer.extend_from_slice(&[0x1B, 0x61, 0x01]);
            buffer.extend_from_slice(dash_line.as_bytes());
            let footer = parsed["footerMessage"].as_str().unwrap_or("Thank you! Visit again.");
            buffer.extend_from_slice(format!("{}\n", sanitize_escpos_text(footer)).as_bytes());
            buffer.extend_from_slice(b"Powered by TableTapy\n\n\n\n");

            // Paper Cut (GS V 65 0)
            buffer.extend_from_slice(&[0x1D, 0x56, 0x41, 0x00]);

            // Conditional cash drawer kick pulse (ESC p 0 25 250) — only on CASH payments
            let mode_upper = parsed["paymentMode"].as_str().unwrap_or("").to_uppercase();
            let cash_received = parsed["amountReceived"].as_f64().unwrap_or(0.0);
            let is_cash_payment = mode_upper.is_empty() || mode_upper.contains("CASH") || cash_received > 0.0;
            if is_cash_payment {
                buffer.extend_from_slice(&[0x1B, 0x70, 0x00, 0x19, 0xFA]);
            }
        }

        Ok(buffer)
    }

    /// Formats a complete ESC/POS thermal chit and prints silently via Windows Spooler (Non-blocking)
    #[tauri::command]
    pub async fn print_receipt(
        printer_name: String,
        chit_json: String,
        copies: Option<u32>,
    ) -> Result<bool, String> {
        let buffer = build_escpos_buffer(&chit_json)?;
        print_raw_escpos(printer_name, buffer, copies).await
    }

    /// Formats a complete ESC/POS thermal chit and prints silently via Kitchen KOT Network IP Socket (Non-blocking)
    #[tauri::command]
    pub async fn print_network_receipt(
        ip: String,
        port: u16,
        chit_json: String,
        copies: Option<u32>,
    ) -> Result<bool, String> {
        let buffer = build_escpos_buffer(&chit_json)?;
        print_network_escpos(ip, port, buffer, copies).await
    }
    #[tauri::command]
    pub async fn print_gdi_text(
        printer_name: String,
        plain_text: String,
        paper_width: Option<String>,
        copies: Option<u32>,
    ) -> Result<bool, String> {
        #[cfg(target_os = "windows")]
        {
            let width = paper_width.unwrap_or_else(|| "80MM".to_string());
            let count = copies.unwrap_or(1);
            tokio::task::spawn_blocking(move || {
                winspool_raw::print_gdi_via_powershell(&printer_name, &plain_text, &width, count)
                    .map(|_| true)
            })
            .await
            .map_err(|e| format!("GDI print task failed: {}", e))?
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = (printer_name, plain_text, paper_width, copies);
            Err("Windows GDI mode is only applicable on Windows".to_string())
        }
    }

    #[cfg(not(target_os = "windows"))]
    #[derive(serde::Serialize, Clone)]
    #[serde(rename_all = "camelCase")]
    pub struct SerialPortDto {
        pub port: String,
        pub label: String,
    }

    #[tauri::command]
    pub async fn list_serial_ports() -> Result<serde_json::Value, String> {
        #[cfg(target_os = "windows")]
        {
            let list = tokio::task::spawn_blocking(win_serial::list_serial_ports)
                .await
                .map_err(|e| format!("Serial port scan failed: {}", e))?;
            serde_json::to_value(list).map_err(|e| e.to_string())
        }
        #[cfg(not(target_os = "windows"))]
        {
            Ok(serde_json::json!(Vec::<SerialPortDto>::new()))
        }
    }

    #[tauri::command]
    pub async fn print_serial_escpos(
        port_name: String,
        baud_rate: Option<u32>,
        data: Vec<u8>,
        copies: Option<u32>,
    ) -> Result<bool, String> {
        #[cfg(target_os = "windows")]
        {
            let payload = repeat_escpos_copies(&data, copies.unwrap_or(1));
            let baud = baud_rate.unwrap_or(9600);
            tokio::task::spawn_blocking(move || {
                win_serial::print_serial_bytes(&port_name, baud, &payload).map(|_| true)
            })
            .await
            .map_err(|e| format!("Serial print task failed: {}", e))?
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = (port_name, baud_rate, data, copies);
            Err("COM serial Bluetooth printing is only supported on Windows".to_string())
        }
    }

    #[tauri::command]
    pub fn get_lan_hub_info() -> Result<String, String> {
        let lan_ip = crate::lan_sync_hub::get_primary_lan_ip();
        let port = crate::lan_sync_hub::LAN_HUB_PORT;
        Ok(serde_json::json!({
            "ok": true,
            "port": port,
            "lanIp": lan_ip,
            "url": format!("http://{}:{}", lan_ip, port),
        })
        .to_string())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_log::Builder::default().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![
            commands::list_printers,
            commands::print_raw_escpos,
            commands::print_gdi_text,
            commands::list_serial_ports,
            commands::print_serial_escpos,
            commands::print_network_escpos,
            commands::test_network_printer,
            commands::scan_lan_printers,
            commands::print_receipt,
            commands::print_network_receipt,
            commands::get_lan_hub_info
        ])
        .setup(|_app| {
            tauri::async_runtime::spawn(lan_sync_hub::start_lan_sync_server());
            log::info!("TableTapy Terminal Desktop initialized successfully");
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while building tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_physical_thermal_printer_ignoring_virtual_drivers() {
        let sample = vec![
            "Microsoft Print to PDF".to_string(),
            "OneNote (Desktop)".to_string(),
            "EPSON TM-T82 Receipt".to_string(),
        ];
        assert!(winspool_raw::is_virtual_printer_name("Microsoft Print to PDF"));
        assert_eq!(
            winspool_raw::pick_best_physical_printer(&sample),
            Some("EPSON TM-T82 Receipt".to_string())
        );
    }

    #[test]
    fn resolves_copy_suffix_and_stale_cloud_printer_fallback() {
        let installed = vec![
            "Microsoft Print to PDF".to_string(),
            "POS-80 (Copy 1)".to_string(),
            "HP LaserJet Pro".to_string(),
        ];
        assert_eq!(
            winspool_raw::resolve_target_printer_from_list("POS-80", &installed, None),
            Ok("POS-80 (Copy 1)".to_string())
        );
        // Stale name synced from dev PC falls back to single thermal printer cleanly
        assert_eq!(
            winspool_raw::resolve_target_printer_from_list("Old-Dev-Printer", &installed, None),
            Ok("POS-80 (Copy 1)".to_string())
        );
        // Multiple thermal printers with missing target must fail clearly instead of guessing wrong station
        let two_thermal = vec![
            "EPSON TM-T82 Receipt".to_string(),
            "TVS RP-3200 STAR".to_string(),
        ];
        let err = winspool_raw::resolve_target_printer_from_list("Missing-Printer", &two_thermal, None)
            .expect_err("Should reject ambiguous stale multi-thermal fallback");
        assert!(err.contains("Missing-Printer"));
        assert!(err.contains("Connected printers:"));
    }

    #[test]
    fn rejects_virtual_only_pc_when_configured_name_missing() {
        let virtual_only = vec![
            "Microsoft Print to PDF".to_string(),
            "OneNote (Desktop)".to_string(),
        ];
        let err = winspool_raw::resolve_target_printer_from_list("Everycom-80", &virtual_only, None)
            .expect_err("Virtual-only PC must return actionable error");
        assert!(err.contains("no physical USB printer driver"));
    }

    #[test]
    fn enumerates_windows_printers_and_serial_ports_cleanly() {
        let printers = winspool_raw::enum_local_printers();
        assert!(printers.is_ok(), "EnumPrintersW should succeed");
        let ports = win_serial::list_serial_ports();
        assert!(ports.len() <= 256);
    }
}
