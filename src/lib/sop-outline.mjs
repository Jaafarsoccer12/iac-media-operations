export function buildSopOutline(blocks) {
  let section = 0;
  let subsection = 0;
  return blocks.flatMap((block, index) => {
    if (!block || block.kind === "image" || !String(block.text ?? "").trim()) return [];
    if (block.kind === "heading") {
      section += 1;
      subsection = 0;
      return [{ id: `sop-section-${index}`, number: String(section), title: String(block.text).trim(), level: 1 }];
    }
    if (block.kind === "subheading") {
      if (section === 0) section = 1;
      subsection += 1;
      return [{ id: `sop-section-${index}`, number: `${section}.${subsection}`, title: String(block.text).trim(), level: 2 }];
    }
    return [];
  });
}
