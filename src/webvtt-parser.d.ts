declare module 'webvtt-parser' {
  interface ParsedWebVTT {
    errors: { message: string; line: number; col?: number }[]
    cues: { startTime: number; endTime: number; text: string }[]
  }
  const module: {
    WebVTTParser: new (entities?: Record<string, string>) => { parse(input: string): ParsedWebVTT }
  }
  export default module
}
declare module 'webvtt-parser/html-entities.json' {
  const entries: Record<string, string>
  export default entries
}
