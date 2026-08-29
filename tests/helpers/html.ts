// renderToStaticMarkup escapes characters such as apostrophes into HTML
// entities (&#x27;), so asserting on the published text — what a visitor
// actually reads — requires decoding entities and stripping tags first.
export function textOf(html: string): string {
  return html
    .replace(/&#x27;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .replace(/<[^>]*>/g, " ");
}
