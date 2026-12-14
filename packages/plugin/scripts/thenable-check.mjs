// Finds where one of Obsidian's components reaches a promise. `Setting`, `ButtonComponent` and every other component
// have a `then(cb)` that calls `cb(this)` for chaining, so to JavaScript each is a thenable: a promise resolved with one -
// returned from a `.then` callback or an async function, awaited, or handed to `resolve` - calls its `then`, which
// resolves it with itself again, in a microtask, forever. Obsidian froze whole when the Shared tab set a row's
// description from a `.then` callback that returned the row (1.0.18). TypeScript says nothing about it.
//
//   node scripts/thenable-check.mjs        (part of `npm run lint:thenables`, run by CI)
import ts from 'typescript'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const configPath = join(root, 'tsconfig.json')
const config = ts.getParsedCommandLineOfConfigFile(configPath, {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (d) => console.error(d) })
if (!config) process.exit(2)
const program = ts.createProgram(config.fileNames, config.options)
const checker = program.getTypeChecker()
const obsidianTypes = `${sep}node_modules${sep}obsidian${sep}`.replaceAll(sep, '/')

/** Whether a value of this type is one of Obsidian's components, whose `then` makes it a thenable. */
function obsidianThenable(type) {
  if (type.isUnion()) return type.types.some(obsidianThenable)
  const then = type.getProperty('then')
  return Boolean(then?.declarations?.some((declaration) => declaration.getSourceFile().fileName.replaceAll('\\', '/').includes(obsidianTypes)))
}

/** A function whose return value a promise takes up: an async one, or a callback of `.then`, `.catch` or `.finally`. */
function feedsPromise(fn) {
  if (fn.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword)) return true
  const call = fn.parent
  if (!call || !ts.isCallExpression(call) || !call.arguments.includes(fn)) return false
  const callee = call.expression
  return ts.isPropertyAccessExpression(callee) && ['then', 'catch', 'finally'].includes(callee.name.text)
}

function enclosingFunction(node) {
  for (let at = node.parent; at; at = at.parent) if (ts.isFunctionLike(at)) return at
  return null
}

const found = []
function report(node, what) {
  const source = node.getSourceFile()
  const { line, character } = source.getLineAndCharacterOfPosition(node.getStart())
  found.push(`${source.fileName.slice(root.length + 1)}:${line + 1}:${character + 1} ${what}: ${node.getText().slice(0, 100)}`)
}

function visit(node) {
  if (ts.isAwaitExpression(node) && obsidianThenable(checker.getTypeAtLocation(node.expression))) report(node, 'awaits a component')
  if (ts.isReturnStatement(node) && node.expression) {
    const fn = enclosingFunction(node)
    if (fn && feedsPromise(fn) && obsidianThenable(checker.getTypeAtLocation(node.expression))) report(node, 'returns a component into a promise')
  }
  if (ts.isArrowFunction(node) && !ts.isBlock(node.body) && feedsPromise(node) && obsidianThenable(checker.getTypeAtLocation(node.body))) {
    report(node.body, 'returns a component into a promise')
  }
  if (ts.isCallExpression(node) && /resolve$/i.test(node.expression.getText()) && node.arguments.some((arg) => obsidianThenable(checker.getTypeAtLocation(arg)))) {
    report(node, 'resolves a promise with a component')
  }
  if (ts.isCallExpression(node) && /^Promise\.(all|allSettled|any|race)$/.test(node.expression.getText())) {
    const items = node.arguments[0]
    if (items && ts.isArrayLiteralExpression(items) && items.elements.some((item) => obsidianThenable(checker.getTypeAtLocation(item)))) {
      report(node, 'hands a component to a promise')
    }
  }
  ts.forEachChild(node, visit)
}

for (const source of program.getSourceFiles()) {
  if (source.isDeclarationFile || !source.fileName.replaceAll('\\', '/').startsWith(root.replaceAll('\\', '/') + '/src/')) continue
  visit(source)
}

if (found.length > 0) {
  console.log(`${found.length} place(s) where one of Obsidian's components reaches a promise - each spins forever once it does:`)
  for (const line of found) console.log(`  ${line}`)
  process.exit(1)
}
console.log("No component of Obsidian's reaches a promise.")
