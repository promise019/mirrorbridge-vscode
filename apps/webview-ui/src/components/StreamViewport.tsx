// ============================================================================
// MirrorBridge — StreamViewport Component
// ============================================================================
// Renders the device stream via WebCodecs + WebGPU/WebGL.
// High-performance rendering pipeline with zero-copy paths.
// ============================================================================

import React, { useEffect, useRef, useState, useCallback } from 'react';
import type { SessionInfo } from '@mirrorbridge/types';
import type { WebViewMessage } from '@mirrorbridge/device-protocol';
import { createRenderer, type FrameRenderer } from '../rendering/gpu-renderer';

interface StreamViewportProps {
  session: SessionInfo | null;
  controlEnabled: boolean;
  sendMessage: (message: WebViewMessage) => void;
}

export const StreamViewport: React.FC<StreamViewportProps> = ({
  session,
  controlEnabled,
  sendMessage,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rendererRef = useRef<FrameRenderer | null>(null);
  const decoderRef = useRef<VideoDecoder | null>(null);
  const frameCountRef = useRef(0);

  // ── Renderer Initialization ─────────────────────────────────────────

  useEffect(() => {
    if (!canvasRef.current) return;

    let destroyed = false;
    const initRenderer = async () => {
      try {
        const renderer = await createRenderer(canvasRef.current!);
        if (destroyed) {
          renderer.destroy();
          return;
        }
        rendererRef.current = renderer;
        console.info(`[StreamViewport] Renderer initialized: ${renderer.type}`);
      } catch (err) {
        console.error('[StreamViewport] Failed to initialize renderer:', err);
      }
    };

    initRenderer();

    return () => {
      destroyed = true;
      rendererRef.current?.destroy();
      rendererRef.current = null;
    };
  }, []);

  // ── Stream & Decoder Lifecycle ──────────────────────────────────────

  useEffect(() => {
    // START IMMEDIATELY if we have a URL, don't wait for 'streaming' state
    const isReady = session && (session.state === 'streaming' || session.state === 'connecting') && session.endpoint?.url;
    if (!isReady || !canvasRef.current) return;

    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d'); // Still needed for PNG fallback
    const url = session.endpoint.url;

    console.info(`[StreamViewport] Connecting to ${url}...`);
    const ws = new WebSocket(url);
    ws.binaryType = 'arraybuffer';

    // Initialize VideoDecoder
    const decoder = new VideoDecoder({
      output: (frame) => {
        if (rendererRef.current) {
          rendererRef.current.renderFrame(frame);
        } else if (ctx) {
          // Fallback to 2D canvas if GPU renderer not ready
          ctx.drawImage(frame, 0, 0, canvas.width, canvas.height);
          frame.close();
        } else {
          frame.close();
        }
      },
      error: (e) => {
        console.error('[StreamViewport] VideoDecoder error:', e);
      },
    });

    // Configure for H.264 (Baseline)
    decoder.configure({
      codec: 'avc1.42E01E', // Baseline profile, Level 3.0
      optimizeForLatency: true,
    });
    decoderRef.current = decoder;

    ws.onmessage = async (event) => {
      const buffer = event.data as ArrayBuffer;
      const data = new Uint8Array(buffer);
      if (frameCountRef.current === 0) {
        console.info(`[StreamViewport] First frame received: ${data.length} bytes`);
      }
      
      if (data.length === 0) return;

      // Detection: PNG starts with 0x89 50 4E 47
      const isPng = data.length > 4 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4E && data[3] === 0x47;

      if (isPng) {
        // Handle legacy PNG fallback
        try {
          const blob = new Blob([buffer], { type: 'image/png' });
          const bitmap = await createImageBitmap(blob);
          
          if (canvas.width !== bitmap.width || canvas.height !== bitmap.height) {
            canvas.width = bitmap.width;
            canvas.height = bitmap.height;
          }

          if (ctx) {
            ctx.drawImage(bitmap, 0, 0);
          }
          bitmap.close();
        } catch (e) {
          console.error('[StreamViewport] PNG decode error:', e);
        }
      } else {
        // Handle H.264 NAL units via WebCodecs
        try {
          // Simple IDR detection (NAL type 7 = SPS, 8 = PPS, 5 = IDR)
          // In many streams, the first packet contains SPS/PPS
          const nalType = data.length > 4 ? (data[4]! & 0x1f) : 0;
          const isKey = nalType === 7 || nalType === 8 || nalType === 5;

          const chunk = new EncodedVideoChunk({
            timestamp: frameCountRef.current++ * 1000, 
            type: isKey ? 'key' : 'delta',
            data: buffer,
          });
          
          if (decoder.state === 'configured') {
            decoder.decode(chunk);
          }
        } catch (e) {
          console.error('[StreamViewport] H.264 decode error:', e);
        }
      }
    };

    ws.onerror = (err) => {
      console.error('[StreamViewport] WebSocket error:', err);
    };

    ws.onclose = () => {
      console.info('[StreamViewport] WebSocket closed');
    };

    return () => {
      ws.close();
      if (decoder.state !== 'closed') {
        decoder.close();
      }
      decoderRef.current = null;
    };
  }, [session]);

  // ── Touch/Click Handler ─────────────────────────────────────────────

  const [dragStart, setDragStart] = useState<{ x: number; y: number; time: number } | null>(null);

  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!canvasRef.current || !session || !controlEnabled) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 1080;
    const y = ((e.clientY - rect.top) / rect.height) * 2400;
    setDragStart({ x, y, time: Date.now() });
    canvasRef.current.setPointerCapture(e.pointerId);
  }, [session, controlEnabled]);

  const handlePointerUp = useCallback(async (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!canvasRef.current || !session || !controlEnabled || !dragStart) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const x2 = ((e.clientX - rect.left) / rect.width) * 1080;
    const y2 = ((e.clientY - rect.top) / rect.height) * 2400;
    
    const dx = Math.abs(x2 - dragStart.x);
    const dy = Math.abs(y2 - dragStart.y);
    const dt = Date.now() - dragStart.time;

    if (dx < 10 && dy < 10 && dt < 300) {
      // It's a Tap
      sendMessage({
        type: 'DEVICE_COMMAND',
        command: {
          type: 'DEVICE_INPUT',
          action: 'tap',
          x: Math.round(dragStart.x),
          y: Math.round(dragStart.y),
          deviceId: session.deviceId,
          sessionId: session.sessionId,
        },
      });
    } else {
      // It's a Swipe
      sendMessage({
        type: 'DEVICE_COMMAND',
        command: {
          type: 'DEVICE_INPUT',
          action: 'swipe',
          x1: Math.round(dragStart.x),
          y1: Math.round(dragStart.y),
          x2: Math.round(x2),
          y2: Math.round(y2),
          durationMs: Math.max(dt, 100),
          deviceId: session.deviceId,
          sessionId: session.sessionId,
        },
      });
    }
    
    setDragStart(null);
    canvasRef.current.releasePointerCapture(e.pointerId);
  }, [session, controlEnabled, dragStart, sendMessage]);

  if (!session) {
    return (
      <div className="stream-viewport">
        <div className="stream-viewport__empty animate-fade-in">
          <div className="stream-viewport__empty-icon">📱</div>
          <div className="stream-viewport__empty-title">No Active Stream</div>
          <div className="stream-viewport__empty-subtitle">
            Select a device from the panel and double-click to start streaming.
            High-performance H.264 hardware acceleration enabled.
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="stream-viewport">
      <canvas
        ref={canvasRef}
        className="stream-viewport__canvas"
        width={1080}
        height={2400}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        style={{
          cursor: controlEnabled ? 'crosshair' : 'default',
          border: controlEnabled ? '2px solid var(--mb-accent-primary)' : '2px solid transparent',
          aspectRatio: '1080 / 2400',
          height: '100%',
          width: 'auto',
          objectFit: 'contain',
          background: '#000',
        }}
        id="stream-canvas"
      />
      {session.state === 'streaming' && (
        <div style={{ position: 'absolute', top: 20, right: 20 }}>
          <span className="badge badge--success animate-fade-in">LIVE</span>
        </div>
      )}
    </div>
  );
};
