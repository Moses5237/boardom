import { Link, Page } from './form.tsx';
import { strings } from './strings.ts';

/** Open to everyone, logged in or not. */
export function Privacy() {
  return (
    <Page title={strings.privacy}>
      {strings.privacyText.map(({ title, text }) => (
        <section key={title}>
          <h2>{title}</h2>
          {text.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </section>
      ))}
      <section>
        <h2>{strings.privacyContact}</h2>
        <p>
          {strings.privacyContactText} <a href={`mailto:${strings.contact}`}>{strings.contact}</a>
        </p>
      </section>
      <nav>
        <Link to="/">{strings.home}</Link>
      </nav>
    </Page>
  );
}
