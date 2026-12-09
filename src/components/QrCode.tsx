import qrcode from 'qrcode-generator';

/** Offline QR code (no network service). The SVG is generated locally from the given text. */
export function QrCode({ text, size = 168, label }: { text: string; size?: number; label: string }) {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  const svg = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
  return <div role="img" aria-label={label} data-testid="qr" className="bg-white rounded-lg p-1.5 inline-block" style={{ width: size, height: size }} dangerouslySetInnerHTML={{ __html: svg }} />;
}
