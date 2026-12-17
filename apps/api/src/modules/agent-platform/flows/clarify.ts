/**
 * The assistant's drafting tools word their questions for the model ("Multiple products match "rice". Ask the user which one they mean.").
 * A form shows the person the question itself: the part meant for the model is dropped, and the candidates are named so they can
 * type the exact one.
 */
export function clarifyLine(out: { clarify: string; candidates?: unknown[] }): string {
  const plain = out.clarify.replace(/\s*Ask the user[^.]*\.?\s*$/i, '').trim();
  // A name that matches nothing is usually a spelling: say so, rather than leave the person with a dead end.
  const question = /^No product matches/i.test(plain) && !/\bspell/i.test(plain) ? `${plain} Check the spelling, or type its product code.` : plain;
  const names = (Array.isArray(out.candidates) ? out.candidates : [])
    .slice(0, 5)
    .map((c) => {
      const row = c as { productCode?: string; description?: string; name?: string };
      return [row.productCode, row.description ?? row.name].filter(Boolean).join(' ');
    })
    .filter(Boolean);
  return names.length ? `${question} Type the exact name or code: ${names.join('; ')}.` : question;
}
