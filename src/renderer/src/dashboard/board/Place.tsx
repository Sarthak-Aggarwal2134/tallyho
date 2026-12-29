import { useContext, type JSX } from 'react'
import type { BoardPlace } from '@shared/board'
import { fileNameOf } from '@shared/changePicture'
import { plainText } from '@shared/sanitize'
import { Files } from '../change/parts'
import { openLinkedFile } from '../why/FileChip'
import { cutName } from './story/pathParts'

/** The name of a file, and its line. Where there is no room the name is cut in its middle, and the line stays. */
export function CutPlace({ name, line }: { name: string; line?: number | undefined }): JSX.Element {
  const [head, tail] = cutName(name)
  return (
    <>
      {head !== '' && <span className="place-head">{head}</span>}
      <span>
        {tail}
        {line !== undefined && `:${line}`}
      </span>
    </>
  )
}

/** A place in the code, which opens it in the user's editor. In the example it is no button: there is no such file. `isWhole`: with its folder. `isCut`: in one line. */
export function Place({ file, line, isExample, isWhole = false, isCut = false }: BoardPlace & { isExample: boolean; isWhole?: boolean; isCut?: boolean }): JSX.Element | null {
  const { base, onError } = useContext(Files)
  if (file === undefined) return null
  const whole = plainText(file)
  const name = isWhole ? whole : plainText(fileNameOf(file))
  const says = isCut ? <CutPlace name={name} line={line} /> : `${name}${line === undefined ? '' : `:${line}`}`
  const className = `board-place${isCut ? ' is-cut' : ''}`
  if (isExample) return <span className={className}>{says}</span>
  return (
    <button type="button" className={className} title={`Open ${whole}`} onClick={() => openLinkedFile({ path: file, ...(line !== undefined && { line }) }, base, onError)}>
      {says}
    </button>
  )
}
