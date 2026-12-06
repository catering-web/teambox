'use client';

/** The registration form a new employee fills in (questions set by the company admin). */
import { Camera, FileImage } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';

import { LanguageSwitch, useLang, useT } from '@/lib/i18n';
import { photoUrls, uploadPhoto } from '@/lib/photos';
import { errorMessage, supabase, type FormAnswer, type FormQuestion } from '@/lib/supabase';

async function load(userId: string) {
  const [q, a] = await Promise.all([
    supabase.from('form_questions').select('*').eq('active', true).order('position').order('created_at'),
    supabase.from('form_answers').select('*').eq('user_id', userId),
  ]);
  const questions = (q.data as FormQuestion[]) ?? [];
  const answers = Object.fromEntries(((a.data as FormAnswer[]) ?? []).map((x) => [x.question_id, x.value ?? '']));
  const photoPaths = questions.filter((x) => x.field === 'photo').map((x) => answers[x.id]);
  return { questions, answers, previews: await photoUrls(photoPaths) };
}

export default function RegistrationForm({
  userId,
  companyName,
  onDone,
  onCancel,
}: {
  userId: string;
  companyName: string;
  onDone: () => void;
  onCancel?: () => void;
}) {
  const t = useT();
  const lang = useLang();
  // Admin-written Spanish versions, when the employee uses Spanish.
  const label = (q: FormQuestion) => (lang === 'es' && q.label_es) || q.label;
  const help = (q: FormQuestion) => (lang === 'es' && q.help_es) || q.help;
  const optionLabel = (q: FormQuestion, i: number) => (lang === 'es' && q.options_es?.[i]) || q.options[i];
  const [questions, setQuestions] = useState<FormQuestion[] | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [previews, setPreviews] = useState<Map<string, string>>(new Map());
  const [uploading, setUploading] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    load(userId).then((d) => {
      if (!active) return;
      setQuestions(d.questions);
      setValues(d.answers);
      setPreviews(d.previews);
    });
    return () => {
      active = false;
    };
  }, [userId]);

  const set = (id: string, v: string) => setValues((x) => ({ ...x, [id]: v }));

  async function pickPhoto(q: FormQuestion, file: File | undefined) {
    if (!file) return;
    setUploading(q.id);
    setError(null);
    try {
      const path = await uploadPhoto(userId, 'registration', file);
      set(q.id, path);
      setPreviews((p) => new Map(p).set(path, URL.createObjectURL(file)));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setUploading(null);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await supabase.rpc('submit_registration', { p_answers: values });
    setBusy(false);
    if (error) setError(errorMessage(error));
    else onDone();
  }

  if (!questions) return <p className="py-10 text-center text-sm text-gray-500">{t('Loading…')}</p>;

  const input =
    'w-full rounded-md border border-gray-300 bg-white px-3 py-2.5 outline-none placeholder:text-gray-400 focus:border-gray-400 focus:ring-4 focus:ring-gray-900/5';
  const chip = (on: boolean) =>
    `rounded-md border px-4 py-2 text-sm font-medium ${on ? 'border-gray-900 bg-gray-900 text-white' : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'}`;

  return (
    <form onSubmit={submit} className="flex w-full max-w-xl flex-col gap-5 rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
      <div>
        <div className="flex items-start gap-3">
          <h2 className="flex-1 text-lg font-semibold tracking-tight">{t('Registration form')}</h2>
          <LanguageSwitch />
        </div>
        <p className="text-sm text-gray-500">
          {t('{company} asks every new team member for these details. Only managers can see your answers.', { company: companyName })}
        </p>
      </div>

      {questions.map((q) => {
        const v = values[q.id] ?? '';
        return (
          <div key={q.id} className="flex flex-col gap-1.5">
            <label className="text-sm font-medium text-gray-900" htmlFor={`q-${q.id}`}>
              {label(q)}
              {q.required ? <span className="text-red-600"> *</span> : <span className="font-normal text-gray-400"> {t('(optional)')}</span>}
            </label>
            {help(q) && <p className="-mt-1 text-xs text-gray-500">{help(q)}</p>}

            {q.field === 'long_text' ? (
              <textarea id={`q-${q.id}`} className={`${input} min-h-24`} value={v} onChange={(e) => set(q.id, e.target.value)} />
            ) : q.field === 'yes_no' ? (
              <div className="flex gap-2">
                {['yes', 'no'].map((o) => (
                  <button type="button" key={o} className={chip(v === o)} onClick={() => set(q.id, o)}>
                    {o === 'yes' ? t('Yes') : t('No')}
                  </button>
                ))}
              </div>
            ) : q.field === 'choice' ? (
              <div className="flex flex-wrap gap-2">
                {q.options.map((o, i) => (
                  <button type="button" key={o} className={chip(v === o)} onClick={() => set(q.id, o)}>
                    {optionLabel(q, i)}
                  </button>
                ))}
              </div>
            ) : q.field === 'photo' ? (
              <div className="flex items-center gap-3">
                {v && previews.get(v) ? (
                  // eslint-disable-next-line @next/next/no-img-element -- private signed URL / local preview
                  <img src={previews.get(v)} alt={label(q)} className="h-20 w-20 rounded-md border border-gray-200 object-cover" />
                ) : (
                  <span className="flex h-20 w-20 items-center justify-center rounded-md border border-dashed border-gray-300 text-gray-400">
                    <FileImage size={22} />
                  </span>
                )}
                <label className="flex cursor-pointer items-center gap-2 rounded-md border border-gray-300 bg-white px-4 py-2 text-sm font-medium hover:bg-gray-50">
                  <Camera size={16} />
                  {uploading === q.id ? t('Uploading…') : v ? t('Replace') : t('Take or choose photo')}
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => pickPhoto(q, e.target.files?.[0])} />
                </label>
              </div>
            ) : (
              <input
                id={`q-${q.id}`}
                className={input}
                value={v}
                onChange={(e) => set(q.id, e.target.value)}
                type={q.field === 'date' ? 'date' : q.field === 'email' ? 'email' : q.field === 'phone' ? 'tel' : 'text'}
                inputMode={q.field === 'number' ? 'decimal' : undefined}
                autoComplete={q.field === 'phone' ? 'tel' : q.field === 'email' ? 'email' : undefined}
              />
            )}
          </div>
        );
      })}

      {error && <p className="rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="flex justify-end gap-2">
        {onCancel && (
          <button type="button" className="rounded-md px-4 py-2 text-sm text-gray-600 hover:bg-gray-100" onClick={onCancel}>
            {t('Later')}
          </button>
        )}
        <button
          disabled={busy || uploading !== null}
          className="rounded-md bg-gray-900 px-5 py-2 text-sm font-medium text-white hover:bg-gray-800 disabled:opacity-60"
        >
          {busy ? t('Saving…') : t('Submit')}
        </button>
      </div>
    </form>
  );
}
