import { strings } from './strings.ts';

/** Grey shapes where the page will be. The word is for screen readers, and shows if it takes long. */
export function Loading() {
  return (
    <div className="loading">
      <p role="status">{strings.loading}</p>
      <div aria-hidden="true">
        <i />
        <i />
        <i />
      </div>
    </div>
  );
}
