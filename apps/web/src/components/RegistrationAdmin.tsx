'use client';

/** Admin: build the registration form. Managers: read a person's answers. */
import { ArrowDown, ArrowUp, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';

import { photoUrls } from '@/lib/photos';
import { useChangeVersion } from '@/lib/realtime';
import { errorMessage, FORM_FIELDS, supabase, type FormAnswer, type FormField, type FormQuestion } from '@/lib/supabase';

const input =
  'w-full rounded-md border border-gray-300 bg-white px-3 py-2 outline-none placeholder:text-gray-400 focus:border-gray-400 focus:ring-4 focus:ring-gray-900/5';

export function FormBuilder() {
  const [questions, setQuestions] = useState<FormQuestion[]>([]);
  const [editing, setEditing] = useState<FormQuestion | 'new' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, reload] = useChangeVersion('form_questions');

  useEffect(() => {
    let active = true;
    supabase
      .from('form_questions')
      .select('*')
      .eq('active', true)
      .order('position')
      .order('created_at')
      .then(({ data }) => active && setQuestions((data as FormQuestion[]) ?? []));
    return () => {
      active = false;
    };
  }, [version]);

  async function move(index: number, dir: -1 | 1) {
    const other = questions[index + dir];
    if (!other) return;
    const list = [...questions];
    [list[index], list[index + dir]] = [list[index + dir], list[index]];
    setQuestions(list);
    // Save the new order (positions 0, 1, 2…).
    await Promise.all(list.map((q, i) => supabase.from('form_questions').update({ position: i }).eq('id', q.id)));
    reload();
  }

  async function remove(q: FormQuestion) {
    if (!confirm(`Remove "${q.label}" from the form? Answers people already gave stay saved.`)) return;
    const { error } = await supabase.from('form_questions').update({ active: false }).eq('id', q.id);
    if (error) setError(errorMessage(error));
    reload();
  }

  return (
    <section className="flex flex-col gap-3">
      <div>
        <h2 className="text-lg font-semibold">Registration form</h2>
        <p className="text-sm text-gray-600">
          New employees fill this in when they join, before you approve them. Ask for things like address, date of
          birth, emergency contact, or a photo of an ID or certificate.
        </p>
      </div>

      <div className="overflow-hidden rounded-lg border border-gray-200 bg-white">
        {questions.length === 0 && (
          <p className="px-4 py-6 text-center text-sm text-gray-500">No questions yet. New employees skip the form.</p>
        )}
        {questions.map((q, i) => (
          <div key={q.id} className="flex items-center gap-3 border-b border-gray-100 px-4 py-3 last:border-0">
            <span className="w-5 text-right text-xs tabular-nums text-gray-400">{i + 1}</span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium">
                {q.label}
                {q.required && <span className="text-red-600"> *</span>}
              </div>
              <div className="truncate text-xs text-gray-500">
                {FORM_FIELDS[q.field]}
                {q.field === 'choice' && `: ${q.options.join(' / ')}`}
                {!q.required && ' · optional'}
                {q.label_es && ' · ES ✓'}
              </div>
            </div>
            <IconButton title="Move up" disabled={i === 0} onClick={() => move(i, -1)}>
              <ArrowUp size={15} />
            </IconButton>
            <IconButton title="Move down" disabled={i === questions.length - 1} onClick={() => move(i, 1)}>
              <ArrowDown size={15} />
            </IconButton>
            <IconButton title="Edit" onClick={() => setEditing(q)}>
              <Pencil size={15} />
            </IconButton>
            <IconButton title="Remove" danger onClick={() => remove(q)}>
              <Trash2 size={15} />
            </IconButton>
          </div>
        ))}
      </div>
      {error && <p className="text-sm text-red-600">{error}</p>}

      {editing ? (
        <QuestionEditor
          question={editing === 'new' ? null : editing}
          nextPosition={questions.length}
          onClose={() => {
            setEditing(null);
            reload();
          }}
        />
      ) : (
        <button
          className="flex w-fit items-center gap-2 rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium hover:bg-gray-50"
          onClick={() => setEditing('new')}
        >
          <Plus size={16} /> Add question
        </button>
      )}
    </section>
  );
}

function QuestionEditor({
  question,
  nextPosition,
  onClose,
}: {
  question: FormQuestion | null;
  nextPosition: number;
  onClose: () => void;
}) {
  const [label, setLabel] = useState(question?.label ?? '');
  const [help, setHelp] = useState(question?.help ?? '');
  const [field, setField] = useState<FormField>(question?.field ?? 'short_text');
  const [options, setOptions] = useState((question?.options ?? []).join('\n'));
  const [required, setRequired] = useState(question?.required ?? true);
  const [labelEs, setLabelEs] = useState(question?.label_es ?? '');
  const [helpEs, setHelpEs] = useState(question?.help_es ?? '');
  const [optionsEs, setOptionsEs] = useState((question?.options_es ?? []).join('\n'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    const opts = options
      .split('\n')
      .map((o) => o.trim())
      .filter(Boolean);
    if (field === 'choice' && opts.length < 2) return setError('Add at least two options, one per line.');
    const optsEs = optionsEs.split('\n').map((o) => o.trim());
    if (field === 'choice' && optsEs.some(Boolean) && optsEs.filter(Boolean).length !== opts.length) {
      return setError('Spanish options: write one for each English option, in the same order.');
    }
    setBusy(true);
    setError(null);
    const row = {
      label: label.trim(),
      help: help.trim() || null,
      field,
      options: field === 'choice' ? opts : [],
      required,
      label_es: labelEs.trim() || null,
      help_es: helpEs.trim() || null,
      options_es: field === 'choice' ? optsEs.filter(Boolean) : [],
    };
    const { error } = question
      ? await supabase.from('form_questions').update(row).eq('id', question.id)
      : await supabase.from('form_questions').insert({ ...row, position: nextPosition });
    setBusy(false);
    if (error) setError(errorMessage(error));
    else onClose();
  }

  return (
    <form onSubmit={save} className="flex flex-col gap-3 rounded-lg border border-gray-200 bg-white p-4 shadow-sm">
      <div className="flex items-center">
        <h3 className="flex-1 text-sm font-semibold">{question ? 'Edit question' : 'New question'}</h3>
        <IconButton title="Cancel" onClick={onClose}>
          <X size={16} />
        </IconButton>
      </div>
      <input className={input} required maxLength={200} placeholder="Question, e.g. Date of birth" value={label} onChange={(e) => setLabel(e.target.value)} />
      <input className={input} maxLength={500} placeholder="Hint (optional), e.g. As on your ID" value={help} onChange={(e) => setHelp(e.target.value)} />
      <label className="flex flex-col gap-1 text-sm font-medium">
        Answer type
        <select className={input} value={field} onChange={(e) => setField(e.target.value as FormField)}>
          {(Object.keys(FORM_FIELDS) as FormField[]).map((f) => (
            <option key={f} value={f}>
              {FORM_FIELDS[f]}
            </option>
          ))}
        </select>
      </label>
      {field === 'choice' && (
        <label className="flex flex-col gap-1 text-sm font-medium">
          Options (one per line)
          <textarea className={`${input} min-h-24`} value={options} onChange={(e) => setOptions(e.target.value)} placeholder={'Full time\nPart time'} />
        </label>
      )}
      <fieldset className="flex flex-col gap-2 rounded-md border border-gray-200 p-3">
        <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-gray-500">Español (optional)</legend>
        <p className="text-xs text-gray-500">Shown to employees who use TeamBox in Spanish. Leave blank to show the English.</p>
        <input className={input} maxLength={200} placeholder="Pregunta, p. ej. Fecha de nacimiento" value={labelEs} onChange={(e) => setLabelEs(e.target.value)} />
        <input className={input} maxLength={500} placeholder="Ayuda (opcional)" value={helpEs} onChange={(e) => setHelpEs(e.target.value)} />
        {field === 'choice' && (
          <textarea className={`${input} min-h-20`} value={optionsEs} onChange={(e) => setOptionsEs(e.target.value)} placeholder={'Opciones en español, una por línea,\nen el mismo orden'} />
        )}
      </fieldset>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} />
        Required
      </label>
      {error && <p className="text-sm text-red-600">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="rounded-md px-4 py-2 text-sm text-gray-600 hover:bg-gray-100" onClick={onClose}>
          Cancel
        </button>
        <button disabled={busy} className="rounded-md bg-gray-900 px-4 py-2 text-sm font-medium text-white hover:bg-gray-800 disabled:opacity-60">
          {busy ? 'Saving…' : question ? 'Save' : 'Add question'}
        </button>
      </div>
    </form>
  );
}

/** Pop-up with one person's registration answers. */
export function RegistrationAnswers({ userId, name, onClose }: { userId: string; name: string; onClose: () => void }) {
  const [data, setData] = useState<{ questions: FormQuestion[]; answers: Map<string, FormAnswer>; photos: Map<string, string> } | null>(
    null,
  );

  useEffect(() => {
    let active = true;
    Promise.all([
      supabase.from('form_questions').select('*').order('position').order('created_at'),
      supabase.from('form_answers').select('*').eq('user_id', userId),
    ]).then(async ([q, a]) => {
      const answers = new Map(((a.data as FormAnswer[]) ?? []).map((x) => [x.question_id, x]));
      // Current questions, plus removed ones this person had answered.
      const questions = ((q.data as FormQuestion[]) ?? []).filter((x) => x.active || answers.has(x.id));
      const photos = await photoUrls(questions.filter((x) => x.field === 'photo').map((x) => answers.get(x.id)?.value));
      if (active) setData({ questions, answers, photos });
    });
    return () => {
      active = false;
    };
  }, [userId]);

  const show = (q: FormQuestion, v: string) => {
    if (q.field === 'yes_no') return v === 'yes' ? 'Yes' : 'No';
    if (q.field === 'date') return new Date(`${v}T00:00:00`).toLocaleDateString(undefined, { dateStyle: 'long' });
    return v;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div
        className="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-xl bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center border-b border-gray-200 px-5 py-4">
          <div className="flex-1">
            <h2 className="font-semibold">{name}</h2>
            <p className="text-xs text-gray-500">Registration form</p>
          </div>
          <IconButton title="Close" onClick={onClose}>
            <X size={18} />
          </IconButton>
        </div>
        <div className="overflow-y-auto px-5 py-4">
          {!data ? (
            <p className="py-6 text-center text-sm text-gray-500">Loading…</p>
          ) : data.answers.size === 0 ? (
            <p className="py-6 text-center text-sm text-gray-500">Not filled in yet.</p>
          ) : (
            <dl className="flex flex-col divide-y divide-gray-100">
              {data.questions.map((q) => {
                const v = data.answers.get(q.id)?.value;
                const url = v && q.field === 'photo' ? data.photos.get(v) : undefined;
                return (
                  <div key={q.id} className="py-3">
                    <dt className="text-xs font-medium text-gray-500">
                      {q.label}
                      {!q.active && ' (removed question)'}
                    </dt>
                    <dd className="mt-0.5 whitespace-pre-wrap text-sm text-gray-900">
                      {!v ? (
                        <span className="text-gray-400">—</span>
                      ) : url ? (
                        <a href={url} target="_blank" rel="noreferrer">
                          {/* eslint-disable-next-line @next/next/no-img-element -- private signed URL */}
                          <img src={url} alt={q.label} className="mt-1 max-h-56 rounded-md border border-gray-200" />
                        </a>
                      ) : (
                        show(q, v)
                      )}
                    </dd>
                  </div>
                );
              })}
            </dl>
          )}
        </div>
      </div>
    </div>
  );
}

function IconButton({
  children,
  title,
  onClick,
  disabled,
  danger,
}: {
  children: React.ReactNode;
  title: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      className={`rounded-md p-1.5 disabled:opacity-30 ${danger ? 'text-gray-400 hover:bg-red-50 hover:text-red-600' : 'text-gray-400 hover:bg-gray-100 hover:text-gray-900'}`}
    >
      {children}
    </button>
  );
}
