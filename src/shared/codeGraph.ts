// The code graph the Graph tab works on, as plain data (made of the code index in main; built by hand in the preview).

export interface CodeNode {
  id: string
  label: string
  /** Relative to the repo root, forward slashes; '' when there is none. */
  file: string
  line?: number
}
export interface CodeEdge {
  source: string
  target: string
  relation: string
}
export interface CodeGraph {
  nodes: CodeNode[]
  edges: CodeEdge[]
  builtAtCommit?: string
  /** Where it is from: the folder, and a stamp that tells one graph from another. */
  source: { dir: string; path: string; stamp: string }
}

/** A run of changed lines (1-based, inclusive) in a file, relative to the repo root. */
export interface ChangedRange {
  file: string
  start: number
  end: number
  /** Lines were only added, after `start`. */
  isInsert?: true
  /**
   * How far in the outermost of these lines stands: 0 at the left edge, outside of every function; 1 one step in, where a class has its
   * own fields. Absent further in, and where nobody looked. The graph has no last line of a function, so this says what it cannot.
   */
  level?: 0 | 1
  /**
   * With level 1: these lines have no field and no constructor of the class. They are a method (or a class) that is new, gone or has
   * another first line; or nobody can tell what they are. Without a level: a new method of a class inside a class.
   */
  holds?: 'method' | 'unclear'
  /** The methods, functions and classes of which the first line is among these. In Java the graph has them from the note above it on. */
  names?: string[]
}
