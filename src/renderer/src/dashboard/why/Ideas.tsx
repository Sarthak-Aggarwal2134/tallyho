import type { JSX } from 'react'
import { plainParagraphs, plainText } from '@shared/sanitize'
import type { Idea } from '@shared/summary'
import { Fold } from '../change/parts'
import { IdeaPicture } from './IdeaPicture'
import { AskAbout, FileChips } from './PageParts'

/** The ideas behind the change, each in two sentences with a drawing, and one step deeper for whoever wants it. */
export const Ideas = ({ ideas, base }: { ideas: readonly Idea[]; base: string | undefined }): JSX.Element => (
  <ul className="ideas" role="list">
    {ideas.map((idea, i) => {
      const deeper = plainParagraphs(idea.deeper ?? '')
      return (
        <li key={i} className="idea">
          <IdeaPicture kind={idea.kind} />
          <h4>{plainText(idea.name)}</h4>
          <p>{plainText(idea.what)}</p>
          {idea.file && <FileChips links={[{ kind: 'file', path: idea.file, ...(idea.line !== undefined && { line: idea.line }) }]} base={base} />}
          <div className="idea-more">
            {deeper && (
              <Fold label="Go one step deeper">
                <p>{deeper}</p>
              </Fold>
            )}
            <AskAbout about={idea.name} question="Explain this to me with an example." />
          </div>
        </li>
      )
    })}
  </ul>
)
