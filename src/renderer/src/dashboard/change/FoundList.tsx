import { useState, type JSX } from 'react'
import { byFolder, fileNameOf, type ChangePicture } from '@shared/changePicture'
import type { Dependant } from '@shared/changeImpact'
import { plainText } from '@shared/sanitize'
import { Some } from '../../shell/Some'
import { Fold, FolderLabel, Label, listed, plural, UsingFiles } from './parts'

const FIRST_FOLDERS = 12

/** Files by folder, each folder a card that opens. */
const Folders = ({ files, label }: { files: readonly Dependant[]; label: string }): JSX.Element => {
  const folders = byFolder(files)
  return (
    <Some list={folders} first={FIRST_FOLDERS} className="folder-cards" label={label} more={`Show all ${folders.length} folders`}>
      {({ folder, files: inside }) => (
        <li key={folder} className="folder-card">
          <Fold label={<FolderLabel folder={folder} count={inside.length} />}>
            <UsingFiles files={inside} label={`Files in ${folder || 'the top folder'}`} />
          </Fold>
        </li>
      )}
    </Some>
  )
}

/** Why the code graph cannot say who relies on some of the change; null when it knows all of it. */
export function blindness(picture: ChangePicture): string | null {
  const names = (is: (c: ChangePicture['changed'][number]) => boolean): string[] => picture.changed.filter(is).map((c) => plainText(fileNameOf(c.path)))
  const [unknown, unsure] = [names((c) => c.isInGraph === false), names((c) => c.isUnsure === true)]
  const reasons = [unknown.length > 0 && `it does not know ${listed(unknown)}`, unsure.length > 0 && `it cannot place what changed in ${listed(unsure)}`].filter(Boolean)
  return reasons.length > 0 ? reasons.join(', and ') : null
}

/** What the code graph found and Claude did not name. */
export function FoundList({ picture }: { picture: ChangePicture }): JSX.Element {
  const [isFurther, setFurther] = useState(false)
  const { checked, found, tests, partly, further } = picture
  const files = found.flatMap((f) => f.files)
  const isNothing = files.length + tests.length + partly.length + further.length === 0
  const blind = blindness(picture)
  return (
    <section className="change-part" aria-labelledby="change-found">
      <h2 id="change-found">Found in the code, not checked</h2>
      {blind !== null ? (
        <p className="change-none">
          {isNothing ? 'The code graph cannot say who relies on this' : 'There may be more, as the code graph cannot see all of this'}: {blind}.
        </p>
      ) : (
        isNothing && <p className="change-none">{checked && checked.length > 0 ? 'Nothing beside what Claude checked.' : 'Nothing in the code graph relies on this.'}</p>
      )}
      {files.length > 0 && <Folders files={files} label="Found in the code, not checked" />}
      {partly.length > 0 && (
        <>
          <h3 className="change-maybe">
            May be affected <span className="change-count">{plural(partly.length, 'file')}</span>
          </h3>
          <p className="change-hint">They use a class or a file of which another part changed. The code graph cannot say whether they feel it.</p>
          <Folders files={partly} label="May be affected" />
        </>
      )}
      {tests.length > 0 && (
        <ul className="folder-cards" aria-label="Tests">
          <li className="folder-card">
            <Fold label={<Label name="Tests" count={tests.length} />}>
              <UsingFiles files={tests} label="Tests that rely on it" withFolder />
            </Fold>
          </li>
        </ul>
      )}
      {further.length > 0 && (
        <p className="change-further">
          {plural(further.length, 'file')} {further.length === 1 ? 'lies' : 'lie'} one step further.{' '}
          <button type="button" className="btn btn-small" aria-expanded={isFurther} onClick={() => setFurther(!isFurther)}>
            {isFurther ? 'Hide them' : 'Show them'}
          </button>
        </p>
      )}
      {isFurther && further.length > 0 && <Folders files={further} label="One step further" />}
    </section>
  )
}
