// Tiny, dependency-free syntax tinting for CodeBlock: strings, numbers, keywords, comments, keys, flags.
// Deliberately light (DESIGN.md §1.4 #13): a hint of colour in our palette, not an IDE theme.

export type CodeLanguage = 'json' | 'bash' | 'js' | 'ts' | 'http' | 'text'
export type TokenKind = 'plain' | 'string' | 'number' | 'keyword' | 'comment' | 'key' | 'flag' | 'punct'
export interface Token {
  kind: TokenKind
  text: string
}

const JS_KEYWORDS =
  /^(?:const|let|var|function|return|await|async|import|from|export|default|new|if|else|for|of|in|try|catch|throw|class|extends|true|false|null|undefined|typeof|interface|type)$/
const BASH_KEYWORDS = /^(?:curl|export|echo|npm|pnpm|npx|docker|git|cd|sudo)$/
const HTTP_METHODS = /^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/

const RULES: Record<Exclude<CodeLanguage, 'text'>, RegExp> = {
  json: /("(?:\\.|[^"\\])*")(\s*:)?|(-?\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b)|\b(true|false|null)\b|([{}[\],:])/g,
  js: /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(\b\d+(?:\.\d+)?\b)|\b([A-Za-z_$][\w$]*)\b(\s*:)?|([{}[\]();,.=<>+\-*/!?&|])/g,
  ts: /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(\b\d+(?:\.\d+)?\b)|\b([A-Za-z_$][\w$]*)\b(\s*:)?|([{}[\]();,.=<>+\-*/!?&|])/g,
  bash: /(#[^\n]*)|("(?:\\.|[^"\\])*"|'[^']*')|(\s--?[A-Za-z][\w-]*)|(\$[A-Za-z_]\w*|\$\{[^}]+\})|\b([a-z][\w-]*)\b|(\\$|[|&;><])/gm,
  http: /^([A-Z]+)(?= )|(https?:\/\/[^\s]+|\/[^\s]*)|^([A-Za-z-]+)(:)|("(?:\\.|[^"\\])*")|(\b\d+\b)/gm,
}

function push(out: Token[], kind: TokenKind, text: string) {
  if (!text) return
  const last = out[out.length - 1]
  if (last && last.kind === kind) last.text += text
  else out.push({ kind, text })
}

/** Split code into tinted tokens. Unknown languages come back as one plain token. */
export function highlight(code: string, language: CodeLanguage = 'text'): Token[] {
  if (language === 'text') return [{ kind: 'plain', text: code }]
  const re = new RegExp(RULES[language].source, RULES[language].flags)
  const out: Token[] = []
  let at = 0
  for (let m = re.exec(code); m; m = re.exec(code)) {
    if (m[0] === '') {
      re.lastIndex++
      continue
    }
    push(out, 'plain', code.slice(at, m.index))
    at = m.index + m[0].length
    const g = m.slice(1)
    if (language === 'json') {
      if (g[0] !== undefined) {
        push(out, g[1] ? 'key' : 'string', g[0])
        if (g[1]) push(out, 'punct', g[1])
      } else if (g[2] !== undefined) push(out, 'number', g[2])
      else if (g[3] !== undefined) push(out, 'keyword', g[3])
      else push(out, 'punct', m[0])
    } else if (language === 'js' || language === 'ts') {
      if (g[0] !== undefined) push(out, 'comment', g[0])
      else if (g[1] !== undefined) push(out, 'string', g[1])
      else if (g[2] !== undefined) push(out, 'number', g[2])
      else if (g[3] !== undefined) {
        if (g[4]) {
          push(out, 'key', g[3])
          push(out, 'punct', g[4])
        } else push(out, JS_KEYWORDS.test(g[3]) ? 'keyword' : 'plain', g[3])
      } else push(out, 'punct', m[0])
    } else if (language === 'bash') {
      if (g[0] !== undefined) push(out, 'comment', g[0])
      else if (g[1] !== undefined) push(out, 'string', g[1])
      else if (g[2] !== undefined) push(out, 'flag', g[2])
      else if (g[3] !== undefined) push(out, 'number', g[3])
      else if (g[4] !== undefined) push(out, BASH_KEYWORDS.test(g[4]) ? 'keyword' : 'plain', g[4])
      else push(out, 'punct', m[0])
    } else {
      if (g[0] !== undefined) push(out, HTTP_METHODS.test(g[0]) ? 'keyword' : 'plain', g[0])
      else if (g[1] !== undefined) push(out, 'string', g[1])
      else if (g[2] !== undefined) {
        push(out, 'key', g[2])
        push(out, 'punct', g[3] ?? '')
      } else if (g[4] !== undefined) push(out, 'string', g[4])
      else push(out, 'number', m[0])
    }
  }
  push(out, 'plain', code.slice(at))
  return out
}
