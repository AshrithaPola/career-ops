// latex-resume-md.mjs: turn a resumeSubheading-family LaTeX resume into markdown.
//
// Two shapes:
//   mode 'cv'   -> cv.md style: "### Title | Company | Dates | Location", "### Name | description | dates",
//                  "## Skills", "## Education" with "### Degree | School | Dates | Location".
//   mode 'lint' -> the markdown dialect the resume gates read (lint-tailored-resume, metric-traceability,
//                  audit-jd-coverage): "### Title | Company" + "**Mon YYYY - Mon YYYY**" date line, the gates'
//                  canonical section headings (## PROFESSIONAL EXPERIENCE ...), and a <!-- source: latex --> marker.
//
// Facts are copied, never rewritten: \textbf -> **, \texttt -> `code`, \href wrappers dropped (link text kept),
// $\sim$ -> ~, \% -> %, \$ -> $, $|$ -> |, "--" -> "-". Layout commands (\vspace, \fontsize, \small ...) are removed.

/** Read a {...} group starting at or after index i (skips whitespace). Returns [content, endIndex] or null. */
export function readGroup(s, i) {
  while (i < s.length && /\s/.test(s[i])) i++;
  if (s[i] !== '{') return null;
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (c === '\\') { j++; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return [s.slice(i + 1, j), j + 1]; }
  }
  throw new Error(`unbalanced braces at offset ${i}`);
}

/** Read n consecutive groups after index i. */
function readGroups(s, i, n) {
  const out = [];
  for (let k = 0; k < n; k++) {
    const g = readGroup(s, i);
    if (!g) throw new Error(`expected ${n} brace groups at offset ${i}, found ${k}`);
    out.push(g[0]); i = g[1];
  }
  return [out, i];
}

/** Strip LaTeX comments (an unescaped % to end of line). */
export function stripComments(s) {
  return s.split('\n').map((l) => l.replace(/(^|[^\\])%.*$/, '$1')).join('\n');
}

/** Convert inline LaTeX to markdown text. */
export function inline(tex) {
  let s = tex;
  // commands with arguments, innermost first by repeating until stable
  const wrap = (name, fn) => {
    let guard = 0;
    for (;;) {
      const idx = s.search(new RegExp(`\\\\${name}(?![a-zA-Z])`));
      if (idx < 0 || guard++ > 500) break;
      const nArgs = fn.length;
      const [args, end] = readGroups(s, idx + name.length + 1, nArgs);
      s = s.slice(0, idx) + fn(...args) + s.slice(end);
    }
  };
  wrap('href', (_url, text) => text);
  wrap('fontsize', (_a, _b) => '');
  wrap('vspace', (_a) => '');
  wrap('hspace', (_a) => '');
  wrap('vadjust', (_a) => '');
  wrap('textit', (t) => t);
  wrap('emph', (t) => t);
  wrap('underline', (t) => t);
  wrap('texttt', (t) => '`' + t + '`');
  wrap('textbf', (t) => { const x = t.replace(/\\(LARGE|Large|large|normalsize|small)(?![a-zA-Z])/g, '').trim(); return x ? '**' + x + '**' : ''; });
  s = s
    .replace(/\$\\sim\$/g, '\u0001')
    .replace(/\$\|\$/g, '|')
    .replace(/\$\\bullet\$/g, '•')
    .replace(/\\(LARGE|Large|large|normalsize|small|footnotesize|scriptsize|tiny|selectfont|unskip|centering|raggedright|noindent)(?![a-zA-Z])/g, '')
    .replace(/\\\\/g, ' ')
    .replace(/\\([%$&_#{}])/g, '$1')
    .replace(/---/g, '-').replace(/--/g, '-')
    .replace(/(^|[^\\])~/g, '$1 ')
    .replace(/[{}]/g, '')
    .replace(/\u0001/g, '~'); // $\sim$ survives the ~ -> space rule above
  // nested bold markers from \textbf{\large X} etc.
  s = s.replace(/\*\*\*\*/g, '');
  return s.replace(/\s+/g, ' ').trim();
}

/** Split the document body into [{name, body}] by \section{...}. */
function sections(doc) {
  const out = [];
  const re = /\\section\*?\{([^}]*)\}/g;
  const marks = [];
  let m;
  while ((m = re.exec(doc))) marks.push({ name: m[1].trim(), start: m.index, bodyStart: re.lastIndex });
  marks.forEach((mk, i) => out.push({ name: mk.name, body: doc.slice(mk.bodyStart, i + 1 < marks.length ? marks[i + 1].start : doc.length) }));
  return out;
}

/** All occurrences of \cmd followed by n groups, with their position. */
function findMacros(body, cmd, n) {
  const out = [];
  const re = new RegExp(`\\\\${cmd}(?![a-zA-Z])`, 'g');
  let m;
  while ((m = re.exec(body))) {
    const [args, end] = readGroups(body, re.lastIndex, n);
    out.push({ pos: m.index, end, args });
    re.lastIndex = end;
  }
  return out;
}

/** Parse a resumeSubheading-family LaTeX resume into a plain structure. */
export function parseLatexResume(source) {
  const src = stripComments(source);
  const bodyStart = src.indexOf('\\begin{document}');
  const doc = bodyStart >= 0 ? src.slice(bodyStart + '\\begin{document}'.length).replace(/\\end\{document\}[\s\S]*$/, '') : src;
  const result = { name: '', headerParts: [], sections: [] };
  const center = doc.match(/\\begin\{center\}([\s\S]*?)\\end\{center\}/);
  if (center) {
    const nameM = center[1].match(/\\textbf\{([^}]*)\}/);
    result.name = nameM ? inline(nameM[1]) : '';
    const afterName = center[1].replace(/^[\s\S]*?\\\\/, '');
    result.headerParts = inline(afterName).split('|').map((x) => x.trim()).filter(Boolean);
  }
  for (const sec of sections(doc)) {
    const s = { name: sec.name, kind: 'text', text: '', entries: [], lines: [] };
    const subs = findMacros(sec.body, 'resumeSubheading', 4);
    const projs = findMacros(sec.body, 'resumeProjectHeading', 2);
    const items = findMacros(sec.body, 'resumeItem', 1);
    const heads = [...subs.map((h) => ({ ...h, kind: 'sub' })), ...projs.map((h) => ({ ...h, kind: 'proj' }))].sort((a, b) => a.pos - b.pos);
    if (heads.length) {
      s.kind = 'entries';
      heads.forEach((h, i) => {
        const next = i + 1 < heads.length ? heads[i + 1].pos : Infinity;
        const bullets = items.filter((it) => it.pos > h.pos && it.pos < next).map((it) => inline(it.args[0]));
        if (h.kind === 'sub') {
          const [org, where, role, dates] = h.args.map(inline);
          s.entries.push({ kind: 'sub', org: org.replace(/\*\*/g, ''), where: where.replace(/\*\*/g, ''), role: role.replace(/\*\*/g, ''), dates: dates.replace(/\*\*/g, ''), bullets });
        } else {
          const raw = inline(h.args[0]).replace(/\*\*/g, '');
          const [name, ...rest] = raw.split(/\s+-\s+/);
          const right = inline(h.args[1]).replace(/\*\*/g, '');
          const dates = right.split('|')[0].trim();
          const link = (h.args[1].match(/\\href\{([^}]*)\}/) || [])[1] || '';
          s.entries.push({ kind: 'proj', name: name.trim(), desc: rest.join(' - ').trim(), dates, link, bullets });
        }
      });
    } else if (/\\item/.test(sec.body)) {
      s.kind = 'lines';
      s.lines = sec.body.split(/\\item(?![a-zA-Z])/).slice(1).map((x) => inline(x.replace(/\\end\{itemize\}[\s\S]*$/, ''))).filter(Boolean);
    } else {
      s.text = inline(sec.body);
    }
    result.sections.push(s);
  }
  return result;
}

const isSkills = (n) => /skills/i.test(n);

/**
 * The heading the gates search for. lint-tailored-resume, audit-jd-coverage and unused-strengths locate sections
 * by these literal names; keeping a .tex name such as "Experience" made their section checks silently skip.
 */
function gateHeading(name) {
  const n = name.trim();
  if (/^(professional )?summary$/i.test(n)) return 'PROFESSIONAL SUMMARY';
  if (/^((professional|work) )?experience$/i.test(n)) return 'PROFESSIONAL EXPERIENCE';
  if (/^projects$/i.test(n)) return 'PROJECTS';
  if (isSkills(n)) return 'SKILLS & CERTIFICATIONS';
  if (/^education$/i.test(n)) return 'EDUCATION';
  return n;
}

/** Render the parsed resume as markdown. opts: { mode: 'cv'|'lint', header?: string } */
export function renderMarkdown(parsed, opts = {}) {
  const mode = opts.mode || 'lint';
  const out = [`# ${parsed.name}`, ''];
  if (mode === 'lint') out.push('<!-- source: latex -->', '');
  out.push(opts.header || parsed.headerParts.join(' | '), '');
  for (const s of parsed.sections) {
    const heading = mode === 'cv' ? (isSkills(s.name) ? 'Skills' : s.name) : gateHeading(s.name);
    out.push(`## ${heading}`, '');
    if (s.kind === 'text') { out.push(s.text, ''); continue; }
    if (s.kind === 'lines') { s.lines.forEach((l) => out.push(l)); out.push(''); continue; }
    for (const e of s.entries) {
      if (e.kind === 'sub') {
        if (mode === 'cv') out.push(`### ${e.role} | ${e.org} | ${e.dates} | ${e.where}`);
        else out.push(`### ${e.role} | ${e.org}`, `**${e.dates}**`);
      } else if (mode === 'cv') {
        out.push(`### ${e.name} | ${e.desc} | ${e.dates}`);
      } else {
        out.push(`### ${e.name} | ${e.desc}`);
      }
      e.bullets.forEach((b) => out.push(`- ${b}`));
      out.push('');
    }
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd() + '\n';
}

export function latexResumeToMarkdown(source, opts = {}) {
  const md = renderMarkdown(parseLatexResume(source), opts);
  if ((opts.mode || 'lint') !== 'lint') return md;
  // "% <!-- coverage-ok: token reason -->" in the .tex justifies a deliberate omission to unused-strengths.
  // Only coverage-ok is carried over: the lint-ignore opt-outs are positional and stay unavailable from .tex.
  const notes = [...source.matchAll(/^\s*%\s*(<!--\s*coverage-ok:[^\n]*?-->)\s*$/gm)].map((m) => m[1]);
  return notes.length ? `${md}\n${notes.join('\n')}\n` : md;
}
