let cachedHash = '';

function computeCanvasSignature() {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = 220;
    canvas.height = 44;
    const ctx = canvas.getContext('2d');
    if (!ctx) return 'no-canvas';
    ctx.textBaseline = 'top';
    ctx.font = '14px Arial';
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(4, 4, 90, 20);
    ctx.fillStyle = '#10b981';
    ctx.fillText('EarnFlow-Device-Check', 8, 12);
    return canvas.toDataURL().slice(-64);
  } catch {
    return 'canvas-err';
  }
}

function computeWebglSignature() {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
    if (!gl) return 'no-webgl';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (!ext) return String(gl.getParameter(gl.RENDERER) || 'gl');
    return `${gl.getParameter(ext.UNMASKED_VENDOR_WEBGL)}|${gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)}`;
  } catch {
    return 'webgl-err';
  }
}

function fallbackHash(str) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  const partA = (h1 >>> 0).toString(16).padStart(8, '0');
  const partB = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${partA}${partB}${partA}${partB}`;
}

export async function getDeviceHash() {
  if (cachedHash) return cachedHash;

  const rawTraits = [
    navigator.platform || '',
    navigator.language || '',
    String(navigator.hardwareConcurrency || 0),
    String(navigator.deviceMemory || 0),
    String(navigator.maxTouchPoints || 0),
    `${window.screen?.width || 0}x${window.screen?.height || 0}x${window.screen?.colorDepth || 0}`,
    Intl.DateTimeFormat().resolvedOptions().timeZone || '',
    computeWebglSignature(),
    computeCanvasSignature()
  ].join('||');

  try {
    if (window.crypto?.subtle) {
      const encoded = new TextEncoder().encode(rawTraits);
      const digest = await window.crypto.subtle.digest('SHA-256', encoded);
      cachedHash = Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      return cachedHash;
    }
  } catch {
    // fallback below
  }

  cachedHash = fallbackHash(rawTraits);
  return cachedHash;
}
