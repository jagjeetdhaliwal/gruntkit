// A program a tool needs that is not part of Gruntkit: the machine must have it when the tool is run from the
// command line or the MCP server. The website brings its own (ffmpeg.wasm), so the need is the same and the
// sentence about it is not: a tool's description ends with it for whoever runs the tool themselves, and a web page
// shows the description without it.
//
// On its own, with nothing imported, because the script every page starts with reads it.

export type Need = 'ffmpeg';

/** The sentence a description ends with, for the command line, the MCP server, catalog.json and llms.txt. */
export const NEED_NOTES: Record<Need, string> = {
  ffmpeg: 'Needs FFmpeg (the CLI uses the one installed on the system).',
};

/** A tool's description as its makers wrote it, with the sentence about what it needs (defineTool in registry.ts). */
export const withNeed = (description: string, needs?: Need): string => (needs ? `${description} ${NEED_NOTES[needs]}` : description);

/** What a web page says a tool does: its description without the sentence for whoever installs the program themselves. */
export function pageBlurb(tool: { description: string; needs?: Need }): string {
  const note = tool.needs && NEED_NOTES[tool.needs];
  return note && tool.description.endsWith(note) ? tool.description.slice(0, -note.length).trimEnd() : tool.description;
}
