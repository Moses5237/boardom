import { useId, useState } from 'react';
import { LIMITS } from '../../shared/src/limits.ts';
import { CallError } from './call-error.ts';
import { Field, Form } from './form.tsx';
import { strings } from './strings.ts';

interface TitleFormProps {
  title: string;
  close: () => void;
  onSave: (title: string) => void;
}

export function TitleForm({ title, close, onSave }: TitleFormProps) {
  const [changed, setChanged] = useState(false);
  return (
    <Form
      submit={strings.save}
      idle={!changed}
      onSubmit={(field) => {
        const wanted = field('title').trim();
        if (!wanted) return Promise.reject(new CallError('bad_title', strings.enterTitle));
        close();
        if (wanted !== title) onSave(wanted);
        return Promise.resolve();
      }}
    >
      <Field
        label={strings.title}
        name="title"
        defaultValue={title}
        autoComplete="off"
        maxLength={LIMITS.title}
        onChange={(e) => {
          setChanged(e.target.value !== title);
        }}
      />
    </Form>
  );
}

export function Select(props: {
  label: string;
  value: string;
  options: [string, string][];
  onPick: (value: string) => void;
  /** Its `data-focus`. */
  focusKey?: string;
}) {
  const id = useId();
  return (
    <div className="field">
      <label htmlFor={id}>{props.label}</label>
      <select
        id={id}
        data-focus={props.focusKey}
        value={props.value}
        onChange={(e) => {
          props.onPick(e.target.value);
        }}
      >
        {props.options.map(([value, text]) => (
          <option key={value} value={value}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
}

export const places = (of: number): [string, string][] =>
  Array.from({ length: of }, (_, i) => [String(i), strings.placeOf(i + 1, of)]);
