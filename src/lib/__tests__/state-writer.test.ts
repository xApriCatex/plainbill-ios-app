import { readFileSync } from 'fs';
import { join } from 'path';
import ts from 'typescript';

function writers(source: string): string[] {
  const file = ts.createSourceFile('state.ts', source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (node: ts.Node, scope: string) => {
    if (ts.isFunctionDeclaration(node) && node.name) scope = node.name.text;
    if (ts.isBinaryExpression(node) && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
      let target = node.left;
      while (ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)) target = target.expression;
      if (ts.isIdentifier(target) && target.text === 'state') found.push(scope);
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) &&
        node.expression.expression.getText(file) === 'Object' && node.expression.name.text === 'assign' &&
        node.arguments[0]?.getText(file) === 'state') found.push(scope);
    ts.forEachChild(node, child => visit(child, scope));
  };
  visit(file, '<module>');
  return found;
}

it('43di: the source guard detects a second writer even when it changes a field in place', () => {
  expect(writers('let state = {}; function set() { state = {}; } function stray() { state.ready = true; }')).toEqual(['set', 'stray']);
});

it.each(['store.ts', 'unlock.native.ts', 'unlock.ts'])('43di: %s has a single state writer', name => {
  expect(writers(readFileSync(join(__dirname, '..', name), 'utf8'))).toEqual(['set']);
});
