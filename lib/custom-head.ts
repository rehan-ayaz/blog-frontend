import { parseDocument } from "htmlparser2";

/** Read already-sanitized declarative head tags, decoding attribute entities once. */
export function customHeadTags(sanitizedHtml: string): Array<{
  tag: "meta" | "link";
  attributes: Record<string, string>;
}> {
  return parseDocument(sanitizedHtml).children.flatMap(node => {
    if (node.type !== "tag" || (node.name !== "meta" && node.name !== "link")) return [];
    const allowed = node.name === "meta" ? ["name", "property", "content"] : ["rel", "href", "type", "sizes"];
    return [{ tag: node.name, attributes: Object.fromEntries(Object.entries(node.attribs).filter(([key]) => allowed.includes(key))) }];
  });
}
