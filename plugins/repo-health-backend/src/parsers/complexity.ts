import type { ComplexityLanguage } from '@internal/backstage-plugin-repo-health-common';

/**
 * Token-based McCabe cyclomatic complexity for C# and TypeScript/JavaScript,
 * in the style of `lizard`: no compiler, no dependencies, deterministic.
 *
 * Each function starts at 1 and gains 1 per decision point: `if`, `for`,
 * `foreach`, `while`, `case`, `catch`, C# `when`, `&&`, `||`, `??` (and their
 * assignment forms), the ternary `?`, and each non-discard arm of a C# switch
 * expression. `else`, `default`, `do`, `?.` and `!` do not count.
 *
 * Lambdas and anonymous functions inside a function count towards that
 * function. Expression-bodied members (`int X => ...;`) and arrow functions
 * assigned to a name are functions of their own.
 *
 * It is an approximation: it does not resolve types, so it can be fooled by
 * unusual formatting (and by apostrophes in JSX text), but it is stable and
 * close to what compiler-based tools report on ordinary code.
 */

export type FunctionComplexity = {
  name: string;
  line: number;
  complexity: number;
};

type Mode = 'cs' | 'js';

const LANGUAGE_BY_EXTENSION: Record<string, ComplexityLanguage> = {
  cs: 'C#',
  ts: 'TypeScript',
  tsx: 'TypeScript',
  mts: 'TypeScript',
  cts: 'TypeScript',
  js: 'JavaScript',
  jsx: 'JavaScript',
  mjs: 'JavaScript',
  cjs: 'JavaScript',
};

export function complexityLanguageOf(
  path: string,
): ComplexityLanguage | undefined {
  const m = /\.([a-z]+)$/i.exec(path);
  return m ? LANGUAGE_BY_EXTENSION[m[1].toLowerCase()] : undefined;
}

/** Generated or vendored source that nobody maintains by hand. */
export function isGeneratedSource(path: string): boolean {
  return (
    /(\.g\.cs|\.g\.i\.cs|\.designer\.cs|\.generated\.[a-z]+|\.d\.[cm]?ts|\.min\.js|(^|\/)assemblyinfo\.cs)$/i.test(
      path,
    ) ||
    /(^|\/)migrations\/.*\.cs$/i.test(path) ||
    /(^|\/)(wwwroot\/lib|__generated__|generated)\//i.test(path)
  );
}

const TEST_DIR =
  /^(tests?|__tests__|__mocks__|specs?|e2e|cypress|playwright|testing|test-?utils)$|(^|[.\-_])((unit|integration|functional|acceptance|component|e2e|end2end|architecture)[.\-_]?)?tests?$/i;

/** Test projects, test files and test helpers. */
export function isTestPath(path: string): boolean {
  if (/\.(test|spec|e2e|cy)\.[cm]?[jt]sx?$/i.test(path)) return true;
  // C# convention: FooTests.cs / FooTest.cs (case-sensitive "T").
  if (/[a-z0-9]Tests?\.cs$/.test(path)) return true;
  return path
    .split('/')
    .slice(0, -1)
    .some(s => TEST_DIR.test(s));
}

// ---------------------------------------------------------------------------
// Tokenizer

type Token = { v: string; k: 'id' | 'op' | 'lit'; line: number };

const OPERATORS = [
  '>>>=',
  '===',
  '!==',
  '**=',
  '<<=',
  '>>=',
  '??=',
  '&&=',
  '||=',
  '...',
  '=>',
  '==',
  '!=',
  '<=',
  '>=',
  '&&',
  '||',
  '??',
  '?.',
  '::',
  '++',
  '--',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '&=',
  '|=',
  '^=',
  '->',
  '**',
];

/** Keywords after which a `/` starts a regex literal rather than a division. */
const JS_REGEX_AFTER = new Set([
  'return',
  'typeof',
  'case',
  'do',
  'else',
  'in',
  'of',
  'new',
  'delete',
  'void',
  'throw',
  'instanceof',
  'yield',
  'await',
]);

function isIdStart(c: string): boolean {
  const code = c.charCodeAt(0);
  if (code < 128) {
    return (
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122) ||
      code === 95 ||
      code === 36
    );
  }
  return /\p{L}/u.test(c);
}

function isIdPart(c: string | undefined): boolean {
  if (c === undefined) return false;
  const code = c.charCodeAt(0);
  if (code < 128) {
    return (
      (code >= 65 && code <= 90) ||
      (code >= 97 && code <= 122) ||
      (code >= 48 && code <= 57) ||
      code === 95 ||
      code === 36
    );
  }
  return /[\p{L}\p{N}]/u.test(c);
}

function isDigit(c: string | undefined): boolean {
  return c !== undefined && c >= '0' && c <= '9';
}

/** '...' or "..." that cannot span lines. Returns the index after it. */
function scanQuoted(src: string, i: number): number {
  const q = src[i];
  let j = i + 1;
  while (j < src.length) {
    const ch = src[j];
    if (ch === '\\') j += 2;
    else if (ch === q) return j + 1;
    else if (ch === '\n') return j;
    else j++;
  }
  return src.length;
}

function skipJsComment(src: string, j: number): number {
  if (src[j + 1] === '/') {
    const e = src.indexOf('\n', j);
    return e < 0 ? src.length : e;
  }
  const e = src.indexOf('*/', j + 2);
  return e < 0 ? src.length : e + 2;
}

/** JS template literal, including nested `${ ... }` expressions. */
function scanTemplate(src: string, i: number): number {
  let j = i + 1;
  while (j < src.length) {
    const ch = src[j];
    if (ch === '\\') j += 2;
    else if (ch === '`') return j + 1;
    else if (ch === '$' && src[j + 1] === '{') j = skipJsExpression(src, j + 2);
    else j++;
  }
  return src.length;
}

function skipJsExpression(src: string, start: number): number {
  let depth = 1;
  let j = start;
  while (j < src.length) {
    const ch = src[j];
    if (ch === '"' || ch === "'") j = scanQuoted(src, j);
    else if (ch === '`') j = scanTemplate(src, j);
    else if (ch === '/' && (src[j + 1] === '/' || src[j + 1] === '*'))
      j = skipJsComment(src, j);
    else {
      if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) return j + 1;
      j++;
    }
  }
  return src.length;
}

/** `/.../flags`, or -1 when it is not a regex literal after all. */
function scanRegex(src: string, i: number): number {
  let j = i + 1;
  let inClass = false;
  while (j < src.length) {
    const ch = src[j];
    if (ch === '\n') return -1;
    if (ch === '\\') {
      j += 2;
      continue;
    }
    if (ch === '[') inClass = true;
    else if (ch === ']') inClass = false;
    else if (ch === '/' && !inClass) {
      j++;
      while (isIdPart(src[j])) j++;
      return j;
    }
    j++;
  }
  return -1;
}

/**
 * C# string or char literal starting at i (regular, verbatim, interpolated,
 * raw), or -1 when there is none. Interpolation holes are skipped.
 */
function scanCsString(src: string, i: number): number {
  let j = i;
  let dollars = 0;
  let verbatim = false;
  while (src[j] === '$') {
    dollars++;
    j++;
  }
  if (src[j] === '@') {
    verbatim = true;
    j++;
    while (src[j] === '$') {
      dollars++;
      j++;
    }
  }
  if (j === i && src[j] === "'") return scanQuoted(src, i);
  if (src[j] !== '"') return -1;
  if (!verbatim) {
    let q = 0;
    while (src[j + q] === '"') q++;
    if (q >= 3) {
      const e = src.indexOf('"'.repeat(q), j + q);
      return e < 0 ? src.length : e + q;
    }
    if (q === 2) return j + 2;
  }
  j++;
  while (j < src.length) {
    const ch = src[j];
    if (verbatim) {
      if (ch === '"') {
        if (src[j + 1] === '"') {
          j += 2;
          continue;
        }
        return j + 1;
      }
    } else {
      if (ch === '\\') {
        j += 2;
        continue;
      }
      if (ch === '"') return j + 1;
      if (ch === '\n') return j;
    }
    if (dollars && ch === '{') {
      if (src[j + 1] === '{') {
        j += 2;
        continue;
      }
      j = skipCsInterpolation(src, j + 1);
      continue;
    }
    j++;
  }
  return src.length;
}

function skipCsInterpolation(src: string, start: number): number {
  let depth = 1;
  let j = start;
  while (j < src.length) {
    const ch = src[j];
    if (ch === '"' || ch === "'" || ch === '@' || ch === '$') {
      const e = scanCsString(src, j);
      if (e >= 0) {
        j = e;
        continue;
      }
    }
    if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return j + 1;
    j++;
  }
  return src.length;
}

function tokenize(src: string, mode: Mode): Token[] {
  const toks: Token[] = [];
  const n = src.length;
  let i = 0;
  let line = 1;
  let lineStart = true;
  const advanceTo = (j: number) => {
    const end = Math.min(j, n);
    for (let x = i; x < end; x++) if (src.charCodeAt(x) === 10) line++;
    i = end;
  };
  const push = (v: string, k: Token['k']) => toks.push({ v, k, line });

  while (i < n) {
    const c = src[i];
    if (c === '\n') {
      line++;
      i++;
      lineStart = true;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '﻿') {
      i++;
      continue;
    }
    const atLineStart = lineStart;
    lineStart = false;

    if (c === '/' && (src[i + 1] === '/' || src[i + 1] === '*')) {
      advanceTo(skipJsComment(src, i));
      continue;
    }
    // C# preprocessor directives; JS hashbang.
    if (
      (mode === 'cs' && c === '#' && atLineStart) ||
      (mode === 'js' && i === 0 && c === '#' && src[1] === '!')
    ) {
      const e = src.indexOf('\n', i);
      i = e < 0 ? n : e;
      continue;
    }
    if (mode === 'cs') {
      if (c === '"' || c === "'" || c === '@' || c === '$') {
        const e = scanCsString(src, i);
        if (e >= 0) {
          push('""', 'lit');
          advanceTo(e);
          continue;
        }
      }
    } else if (c === '"' || c === "'") {
      push('""', 'lit');
      advanceTo(scanQuoted(src, i));
      continue;
    } else if (c === '`') {
      push('""', 'lit');
      advanceTo(scanTemplate(src, i));
      continue;
    } else if (c === '/') {
      const prev = toks[toks.length - 1];
      const regexAllowed =
        !prev ||
        (prev.k === 'op' && !/^[)\]}<>]$|^\+\+$|^--$/.test(prev.v)) ||
        (prev.k === 'id' && JS_REGEX_AFTER.has(prev.v));
      if (regexAllowed) {
        const e = scanRegex(src, i);
        if (e > 0) {
          push('/re/', 'lit');
          advanceTo(e);
          continue;
        }
      }
    }
    if (
      isIdStart(c) ||
      (mode === 'cs' && c === '@' && isIdStart(src[i + 1] ?? ' ')) ||
      (mode === 'js' && c === '#' && isIdStart(src[i + 1] ?? ' '))
    ) {
      let j = i + 1;
      while (isIdPart(src[j])) j++;
      push(src.slice(c === '@' ? i + 1 : i, j), 'id');
      i = j;
      continue;
    }
    if (isDigit(c) || (c === '.' && isDigit(src[i + 1]))) {
      let j = i + 1;
      while (
        j < n &&
        (isIdPart(src[j]) || (src[j] === '.' && isDigit(src[j + 1])))
      )
        j++;
      push(src.slice(i, j), 'lit');
      i = j;
      continue;
    }
    let op = c;
    for (const candidate of OPERATORS) {
      if (src.startsWith(candidate, i)) {
        // `a?.5:1` is a ternary, not optional chaining.
        if (candidate === '?.' && isDigit(src[i + 2])) continue;
        op = candidate;
        break;
      }
    }
    push(op, 'op');
    i += op.length;
  }
  return toks;
}

// ---------------------------------------------------------------------------
// Structure

type Kind =
  | 'root'
  | 'paren'
  | 'type'
  | 'function'
  | 'lambda'
  | 'control'
  | 'switchExpr'
  | 'other';

type Fn = { name: string; line: number; complexity: number };

type Group = {
  open: '' | '(' | '[' | '{';
  kind: Kind;
  /** Type name, or property name for accessor blocks. */
  name?: string;
  /** Function whose body this block is. */
  fn?: Fn;
  /** Expression-bodied function running at this level until `;` / `,`. */
  exprFn?: Fn;
  /** Index of the first token of the current statement/expression. */
  headerStart: number;
  /** Object/type literal inside an expression or a type annotation. */
  literal?: boolean;
};

const CONTROL = new Set([
  'if',
  'else',
  'for',
  'foreach',
  'while',
  'do',
  'switch',
  'try',
  'catch',
  'finally',
  'using',
  'lock',
  'fixed',
  'unsafe',
  'checked',
  'unchecked',
  'case',
  'default',
  'with',
]);

const MODIFIERS = new Set([
  'public',
  'private',
  'protected',
  'internal',
  'static',
  'async',
  'override',
  'virtual',
  'abstract',
  'sealed',
  'readonly',
  'extern',
  'partial',
  'export',
  'declare',
  'required',
  'file',
]);

const NOT_A_FUNCTION_NAME = new Set([
  ...CONTROL,
  'return',
  'new',
  'typeof',
  'sizeof',
  'nameof',
  'await',
  'throw',
  'function',
  'base',
  'this',
  'super',
]);

const ACCESSORS = new Set(['get', 'set', 'init', 'add', 'remove']);

/** Tokens after which `{` opens a block or body rather than a literal. */
const LITERAL_NOT_AFTER = new Set([')', ';', '{', '}', '=>', ']', '>']);

const OPENER_OF: Record<string, Group['open']> = {
  ')': '(',
  ']': '[',
  '}': '{',
};

function isOpen(v: string) {
  return v === '(' || v === '[' || v === '{';
}
function isClose(v: string) {
  return v === ')' || v === ']' || v === '}';
}

/** Indexes of the tokens of h that are not inside brackets. */
function topLevel(h: Token[]): number[] {
  const out: number[] = [];
  let depth = 0;
  h.forEach((t, idx) => {
    if (t.k === 'op' && isClose(t.v)) depth--;
    if (depth === 0) out.push(idx);
    if (t.k === 'op' && isOpen(t.v)) depth++;
  });
  return out;
}

function findTop(h: Token[], top: number[], v: string): number {
  for (const idx of top) if (h[idx].v === v && h[idx].k !== 'lit') return idx;
  return -1;
}

/** Drops leading C# attributes `[...]` and TS decorators `@x.y(...)`. */
function stripPrefixes(h: Token[], mode: Mode): Token[] {
  let s = 0;
  const skipGroup = (from: number) => {
    let depth = 0;
    for (let j = from; j < h.length; j++) {
      if (isOpen(h[j].v)) depth++;
      else if (isClose(h[j].v) && --depth === 0) return j + 1;
    }
    return h.length;
  };
  for (;;) {
    if (mode === 'cs' && h[s]?.v === '[') s = skipGroup(s);
    else if (mode === 'js' && h[s]?.v === '@' && h[s + 1]?.k === 'id') {
      s += 2;
      while (h[s]?.v === '.' && h[s + 1]?.k === 'id') s += 2;
      if (h[s]?.v === '(') s = skipGroup(s);
    } else break;
  }
  return h.slice(s);
}

/** Name of the function whose parameter list opens at h[p]. */
function nameBefore(h: Token[], p: number): string | undefined {
  let j = p - 1;
  if (h[j]?.v === '>') {
    let depth = 0;
    for (; j >= 0; j--) {
      if (h[j].v === '>') depth++;
      else if (h[j].v === '<' && --depth === 0) break;
    }
    j--;
  }
  const t = h[j];
  if (!t) return undefined;
  if (t.k === 'op' && h[j - 1]?.v === 'operator') return `operator${t.v}`;
  if (t.k === 'id' && !NOT_A_FUNCTION_NAME.has(t.v)) return t.v;
  return undefined;
}

/** Name for `const f = () => ...`, `int X => ...`, `M(int a) => ...`. */
function lambdaName(h: Token[], mode: Mode): string | undefined {
  const top = topLevel(h);
  for (const decl of ['const', 'let', 'var']) {
    const d = findTop(h, top, decl);
    if (d >= 0 && h[d + 1]?.k === 'id') return h[d + 1].v;
  }
  const eq = findTop(h, top, '=');
  if (eq > 0) {
    // `handler: Fn = () => ...` names the field, not the type.
    const colon = top.find(idx => idx < eq && h[idx].v === ':');
    const at = colon !== undefined ? colon - 1 : eq - 1;
    return h[at]?.k === 'id' ? h[at].v : undefined;
  }
  const colon = findTop(h, top, ':');
  if (mode === 'js' && colon > 0 && h[colon - 1].k === 'id') {
    return h[colon - 1].v; // object property `key: () => ...`
  }
  const paren = findTop(h, top, '(');
  if (paren > 0) {
    const n = nameBefore(h, paren);
    if (n && n !== 'async') return n;
  }
  const arrow = findTop(h, top, '=>');
  const lastBeforeArrow = arrow > 0 ? h[arrow - 1] : h[h.length - 1];
  if (
    mode === 'cs' &&
    lastBeforeArrow?.k === 'id' &&
    (arrow > 1 || (arrow < 0 && h.length > 1))
  ) {
    return lastBeforeArrow.v; // C# property `int X => ...`
  }
  return undefined;
}

type Classified = { kind: Kind; name?: string };

/** What the block opened by `{` after header tokens h is. */
function classify(raw: Token[], mode: Mode, parent: Group): Classified {
  let h = stripPrefixes(raw, mode);
  if (mode === 'cs') {
    // Generic constraints: `void M<T>() where T : class {`.
    const top = topLevel(h);
    const w = top.find(idx => idx > 0 && h[idx].v === 'where');
    if (w !== undefined) h = h.slice(0, w);
  }
  if (!h.length) return { kind: 'control' };
  const top = topLevel(h);
  const last = h[h.length - 1];
  if (mode === 'cs' && last.v === 'switch') return { kind: 'switchExpr' };
  if (findTop(h, top, '=>') >= 0) {
    return { kind: 'lambda', name: lambdaName(h, mode) };
  }
  if (mode === 'js') {
    const f = findTop(h, top, 'function');
    if (f >= 0) {
      let j = f + 1;
      if (h[j]?.v === '*') j++;
      const name = h[j]?.k === 'id' ? h[j].v : lambdaName(h.slice(0, f), mode);
      return { kind: 'function', name };
    }
  }
  if (mode === 'cs' && findTop(h, top, 'delegate') >= 0) {
    return { kind: 'lambda' };
  }

  let first = 0;
  while (first < h.length - 1 && MODIFIERS.has(h[first].v)) first++;
  const head = h[first].v;
  if (CONTROL.has(head)) return { kind: 'control' };

  const typeKeywords =
    mode === 'cs'
      ? ['class', 'struct', 'interface', 'enum', 'namespace', 'record']
      : ['class'];
  for (const kw of typeKeywords) {
    const at = findTop(h, top, kw);
    if (at >= 0) {
      let j = at + 1;
      if (h[j]?.v === 'struct' || h[j]?.v === 'class') j++; // record struct
      return { kind: 'type', name: h[j]?.k === 'id' ? h[j].v : undefined };
    }
  }
  if (
    mode === 'js' &&
    ['interface', 'enum', 'namespace', 'module', 'global'].includes(head) &&
    findTop(h, top, '=') < 0
  ) {
    return { kind: 'type', name: h[first + 1]?.v };
  }

  if (mode === 'cs' && h.length - first === 1 && ACCESSORS.has(head)) {
    return {
      kind: 'function',
      name: parent.name ? `${parent.name}.${head}` : head,
    };
  }

  for (const v of ['=', 'new', 'return', 'throw', 'yield', 'await']) {
    if (findTop(h, top, v) >= 0) return { kind: 'other' };
  }

  const paren = findTop(h, top, '(');
  if (paren > 0) {
    const name = nameBefore(h, paren);
    if (name) return { kind: 'function', name };
  }

  // Property block (`int X { get; set; }`), object literal, initializer.
  const lastId = [...top].reverse().find(idx => h[idx].k === 'id');
  return {
    kind: 'other',
    name: lastId !== undefined ? h[lastId].v : undefined,
  };
}

/** Is the `?` at toks[i] a conditional operator (not `int?`, not `x?: T`)? */
function isTernary(toks: Token[], i: number, mode: Mode): boolean {
  const next = toks[i + 1];
  if (!next) return false;
  const notAfter =
    mode === 'cs'
      ? [':', ')', ',', ']', ';', '=', '>', '[', '?', '}', '.']
      : [':', ')', ',', ']', ';', '=', '>', '?', '}', '.'];
  if (notAfter.includes(next.v) && next.k === 'op') return false;
  let depth = 0;
  for (let j = i + 1; j < toks.length && j < i + 400; j++) {
    const t = toks[j];
    if (t.k !== 'op') continue;
    if (isOpen(t.v)) depth++;
    else if (isClose(t.v)) {
      if (--depth < 0) return false;
    } else if (t.v === ';') return false;
    else if (depth === 0) {
      if (t.v === ':') return true;
      if (t.v === '=>' || t.v === '=' || t.v === ',') return false;
    }
  }
  return false;
}

/**
 * Cyclomatic complexity of every function in one source file.
 *
 * Decision points outside any function (C# top-level statements, module-level
 * JS) are reported as a function named `(top level)` when there are any.
 */
export function analyzeComplexity(
  src: string,
  language: ComplexityLanguage,
): FunctionComplexity[] {
  const mode: Mode = language === 'C#' ? 'cs' : 'js';
  const toks = tokenize(src, mode);
  const out: Fn[] = [];
  const topLevelFn: Fn = { name: '(top level)', line: 1, complexity: 1 };
  const stack: Group[] = [{ open: '', kind: 'root', headerStart: 0 }];
  const top = () => stack[stack.length - 1];

  const currentFn = (): Fn | undefined => {
    for (let s = stack.length - 1; s >= 0; s--) {
      const g = stack[s];
      if (g.exprFn) return g.exprFn;
      if (g.fn) return g.fn;
    }
    return undefined;
  };
  const qualify = (name: string) => {
    for (let s = stack.length - 1; s >= 0; s--) {
      if (stack[s].kind === 'type' && stack[s].name) {
        return `${stack[s].name}.${name}`;
      }
    }
    return name;
  };
  const decision = () => {
    (currentFn() ?? topLevelFn).complexity++;
  };
  const endExpr = (g: Group) => {
    if (g.exprFn) {
      out.push(g.exprFn);
      g.exprFn = undefined;
    }
  };
  // Commas separate arguments, elements and initializer members. At file or
  // type level they only occur in base lists and generics, which must stay
  // part of the header.
  const resetsOnComma = (g: Group) =>
    g.open === '(' ||
    g.open === '[' ||
    g.kind === 'other' ||
    g.kind === 'switchExpr';

  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    const g = top();
    if (t.k === 'lit') continue;
    if (t.k === 'id') {
      const next = toks[i + 1]?.v;
      switch (t.v) {
        case 'if':
        case 'while':
        case 'foreach':
          if (next === '(') decision();
          break;
        case 'for':
          if (next === '(' || next === 'await') decision();
          break;
        case 'catch':
          if (next === '(' || next === '{') decision();
          break;
        case 'case': {
          const prev = toks[i - 1]?.v;
          if (
            !prev ||
            prev === ';' ||
            prev === '{' ||
            prev === '}' ||
            prev === ':'
          )
            decision();
          break;
        }
        case 'when':
          if (mode === 'cs') decision();
          break;
        default:
      }
      continue;
    }
    switch (t.v) {
      case '{': {
        // After `:`, `<`, `|`, `=`, `,`, `(`... a brace is an object or type
        // literal (`f(): { a: T } {`), never a body; it must not end the
        // surrounding header either.
        const prev = toks[i - 1];
        const literal = prev?.k === 'op' && !LITERAL_NOT_AFTER.has(prev.v);
        const c: Classified = literal
          ? { kind: 'other' }
          : classify(toks.slice(g.headerStart, i), mode, g);
        const ng: Group = {
          open: '{',
          kind: c.kind,
          name: c.name,
          headerStart: i + 1,
          literal,
        };
        if (c.kind === 'function' || (c.kind === 'lambda' && !currentFn())) {
          const header = stripPrefixes(toks.slice(g.headerStart, i), mode);
          ng.fn = {
            name: qualify(c.name ?? '(anonymous)'),
            line: header[0]?.line ?? t.line,
            complexity: 1,
          };
        }
        stack.push(ng);
        break;
      }
      case '(':
      case '[':
        stack.push({ open: t.v, kind: 'paren', headerStart: i + 1 });
        break;
      case ')':
      case ']':
      case '}': {
        const want = OPENER_OF[t.v];
        let idx = stack.length - 1;
        while (idx > 0 && stack[idx].open !== want) idx--;
        if (idx === 0) break; // stray closer: ignore
        const closedLiteral = stack[idx].literal;
        while (stack.length > idx) {
          const p = stack.pop()!;
          endExpr(p);
          if (p.fn) out.push(p.fn);
        }
        if (t.v === '}' && !closedLiteral) top().headerStart = i + 1;
        break;
      }
      case ';':
        endExpr(g);
        g.headerStart = i + 1;
        break;
      case ',':
        if (resetsOnComma(g)) {
          endExpr(g);
          g.headerStart = i + 1;
        }
        break;
      case '=>': {
        if (g.kind === 'switchExpr') {
          if (toks[i - 1]?.v !== '_') decision();
          break;
        }
        if (toks[i + 1]?.v === '{') break; // block body: handled at `{`
        if (!currentFn()) {
          const h = stripPrefixes(toks.slice(g.headerStart, i), mode);
          let name = lambdaName(h, mode);
          if (
            mode === 'cs' &&
            h.length === 1 &&
            ACCESSORS.has(h[0].v) &&
            g.name
          ) {
            name = `${g.name}.${h[0].v}`;
          }
          g.exprFn = {
            name: qualify(name ?? '(anonymous)'),
            line: h[0]?.line ?? t.line,
            complexity: 1,
          };
        }
        break;
      }
      case '&&':
      case '||':
      case '??':
      case '&&=':
      case '||=':
      case '??=':
        decision();
        break;
      case '?':
        // `method?(): T` in a TS interface or class is an optional member.
        if (g.kind === 'type' && toks[i + 1]?.v === '(') break;
        if (isTernary(toks, i, mode)) decision();
        break;
      default:
    }
  }
  while (stack.length) {
    const p = stack.pop()!;
    endExpr(p);
    if (p.fn) out.push(p.fn);
  }
  if (topLevelFn.complexity > 1) out.push(topLevelFn);
  return out
    .sort((a, b) => a.line - b.line)
    .map(({ name, line, complexity }) => ({ name, line, complexity }));
}
