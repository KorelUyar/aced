// Writes a small made-up PDF for the 0.7 checks: one page with exercise 3 (sub-questions a, b and
// b) 1) 2)), exercise 4 below it, and the solutions of exercise 3 in a hidden button's appearance
// (as e-books do behind «Lösung anzeigen»). No real book is used.
function pdf() {
  const text = (x, y, s, size = 10) => `BT /F1 ${size} Tf ${x} ${y} Td (${s.replace(/[()\\]/g, (c) => "\\" + c)}) Tj ET`;
  const page = [
    text(40, 760, "3. Versicherungen zuordnen", 12),
    text(40, 730, "a) Nennen Sie den Fachausdruck fuer die Rueckforderung."),
    text(40, 650, "b) Nennen Sie die Versicherung."),
    text(60, 620, "1) Schaden am eigenen Auto"),
    text(60, 560, "2) Schaden am fremden Auto"),
    text(40, 400, "4. Eine andere Aufgabe", 12),
    text(40, 370, "a) Etwas anderes."),
  ].join("\n");
  const ap = [text(0, 300, "Regress"), text(20, 210, "Vollkasko"), text(20, 150, "Motorfahrzeug-Haftpflicht"), text(20, 136, "des Lenkers")].join("\n");
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [5 0 R] >> >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 6 0 R /Annots [5 0 R] >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /Type /Annot /Subtype /Widget /FT /Btn /Ff 65536 /T (Loesung_3) /F 6 /Rect [40 400 540 720] /AP << /N 7 0 R >> >>",
    `<< /Length ${page.length} >>\nstream\n${page}\nendstream`,
    `<< /Type /XObject /Subtype /Form /BBox [0 0 500 320] /Resources << /Font << /F1 4 0 R >> >> /Length ${ap.length} >>\nstream\n${ap}\nendstream`,
  ];
  let out = "%PDF-1.4\n";
  const at = [];
  objs.forEach((o, i) => {
    at.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${at.map((n) => String(n).padStart(10, "0") + " 00000 n \n").join("")}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
module.exports = { pdf };
