// Puts a name on a certificate template. Sizes are in points on an A4 landscape page.
const PAGE = [841.89, 595.28];

// left/width: the line for the name on the template; baseline: where the letters stand, just above the line.
export const LAYOUTS = {
  participant: { template: 'participant.jpg', font: 'Montserrat-Bold.ttf', left: 49, width: 397, baseline: 242, size: 30, align: 'left', color: [0.106, 0.047, 0.231] },
  finalist: { template: 'finalist.jpg', font: 'PlayfairDisplay-Medium.ttf', left: 142, width: 558, baseline: 306, size: 34, align: 'center', color: [0.106, 0.047, 0.231] },
};

/** pdfLib and fontkit are passed in: Deno and the tests load them differently. */
export async function buildCertificate({ pdfLib, fontkit, kind, name, template, font: fontBytes }) {
  const layout = LAYOUTS[kind];
  const pdf = await pdfLib.PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setTitle(`QUATATHON 2027 | ${name}`);
  pdf.setAuthor('QUATATHON');
  const font = await pdf.embedFont(fontBytes);
  const page = pdf.addPage(PAGE);
  page.drawImage(await pdf.embedJpg(template), { x: 0, y: 0, width: PAGE[0], height: PAGE[1] });
  // A long name gets smaller letters instead of leaving the line.
  const size = Math.min(layout.size, (layout.size * layout.width) / font.widthOfTextAtSize(name, layout.size));
  const free = layout.width - font.widthOfTextAtSize(name, size);
  page.drawText(name, {
    x: layout.left + (layout.align === 'center' ? free / 2 : 0),
    y: layout.baseline, size, font, color: pdfLib.rgb(...layout.color),
  });
  return pdf.save();
}
