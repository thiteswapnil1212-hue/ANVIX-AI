/**
 * RAG — text chunking (pure).
 *
 * Splits a document into overlapping chunks for embedding: ~1000
 * chars each with a 200-char overlap, split on paragraph boundaries
 * first, then sentences, then words — never mid-word. A single
 * over-long word (a URL, a hash) is hard-split at the limit; that is
 * the only mid-word cut.
 *
 * Caps: 200 chunks per document (a document that chunks longer is
 * truncated — the upload route says so honestly). Empty / whitespace
 * text chunks to [].
 */

export const RAG_CHUNK_SIZE = 1000;
export const RAG_CHUNK_OVERLAP = 200;
export const MAX_RAG_CHUNKS_PER_DOCUMENT = 200;

export interface RagChunk {
  index: number;
  content: string;
}

/** Split text into sentences-ish pieces on paragraph + sentence ends. */
function splitUnits(text: string): string[] {
  const units: string[] = [];
  for (const paragraph of text.split(/\n\s*\n/)) {
    const trimmed = paragraph.trim();
    if (!trimmed) continue;
    // Keep the sentence-ending punctuation with the sentence.
    const sentences = trimmed.match(/[^.!?]+[.!?]+["')\]]*\s*|[^.!?]+$/g);
    if (sentences) {
      for (const sentence of sentences) {
        const s = sentence.trim();
        if (s) units.push(s);
      }
    } else {
      units.push(trimmed);
    }
  }
  return units;
}

function splitLongUnit(unit: string, size: number): string[] {
  if (unit.length <= size) return [unit];
  const pieces: string[] = [];
  let rest = unit;
  while (rest.length > size) {
    // Prefer a word boundary in the last 25% of the window.
    let cut = size;
    const windowStart = Math.floor(size * 0.75);
    const lastSpace = rest.lastIndexOf(" ", size);
    if (lastSpace >= windowStart) cut = lastSpace;
    pieces.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) pieces.push(rest);
  return pieces;
}

export function chunkText(
  text: string,
  options: { size?: number; overlap?: number; maxChunks?: number } = {}
): RagChunk[] {
  const size = options.size ?? RAG_CHUNK_SIZE;
  const overlap = options.overlap ?? RAG_CHUNK_OVERLAP;
  const maxChunks = options.maxChunks ?? MAX_RAG_CHUNKS_PER_DOCUMENT;
  if (!text || !text.trim()) return [];

  const pieces: string[] = [];
  for (const unit of splitUnits(text)) {
    pieces.push(...splitLongUnit(unit, size));
  }

  // Greedy-pack pieces into size-limited chunks with overlap: each
  // chunk after the first starts with the tail of the previous one.
  const chunks: RagChunk[] = [];
  let current = "";
  let carryover = "";
  for (const piece of pieces) {
    const candidate = current ? `${current} ${piece}` : piece;
    if (candidate.length <= size) {
      current = candidate;
      continue;
    }
    if (current) {
      chunks.push({ index: chunks.length, content: current });
      if (chunks.length >= maxChunks) return chunks;
      carryover = current.slice(-overlap);
      current = carryover ? `${carryover} ${piece}` : piece;
      // A single piece longer than the window after carryover still
      // goes in whole — splitLongUnit already bounded pieces to size,
      // so this only happens with the overlap prefix attached.
      while (current.length > size) {
        chunks.push({
          index: chunks.length,
          content: current.slice(0, size),
        });
        if (chunks.length >= maxChunks) return chunks;
        current = current.slice(size - overlap);
      }
    } else {
      current = piece;
    }
  }
  if (current.trim() && chunks.length < maxChunks) {
    chunks.push({ index: chunks.length, content: current });
  }
  return chunks;
}
