import { NextRequest, NextResponse } from 'next/server';
import net from 'net';
import { authorizeHardwareRequest } from '@/utils/hardwareAuth';

export async function POST(req: NextRequest) {
  if (!(await authorizeHardwareRequest(req))) {
    return NextResponse.json({ success: false, message: 'Unauthorized hardware request' }, { status: 401 });
  }
  try {
    const { ip, port = 9100 } = await req.json();

    if (!ip || typeof ip !== 'string') {
      return NextResponse.json({ success: false, message: 'Invalid IP address' }, { status: 400 });
    }

    const cleanIp = ip.trim();
    const portNum = Number(port) || 9100;

    const reachable = await new Promise<boolean>((resolve) => {
      let finished = false;
      const socket = net.createConnection({ host: cleanIp, port: portNum, timeout: 2500 }, () => {
        if (!finished) {
          finished = true;
          socket.destroy();
          resolve(true);
        }
      });

      socket.on('timeout', () => {
        if (!finished) {
          finished = true;
          socket.destroy();
          resolve(false);
        }
      });

      socket.on('error', (err) => {
        console.error('[API Ping] Socket error:', err);
        if (!finished) {
          finished = true;
          socket.destroy();
          resolve(false);
        }
      });
    });

    if (reachable) {
      return NextResponse.json({
        success: true,
        message: `Connected successfully to Kitchen KOT printer at ${cleanIp}:${portNum}`
      });
    } else {
      return NextResponse.json({
        success: false,
        message: `Kitchen printer unreachable at ${cleanIp}:${portNum}. Verify printer power, LAN cable, and IP.`
      });
    }
  } catch (err: any) {
    return NextResponse.json({ success: false, message: err?.message || 'Connection test failed' });
  }
}
