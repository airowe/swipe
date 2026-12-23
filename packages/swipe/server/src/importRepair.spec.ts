import { describe, expect, it } from 'bun:test';
import { compileSource, parseProgram } from './extract';
import { repairDuplicateImports } from './importRepair';

const BODY = 'export const value = 1;\n';

describe('repairDuplicateImports', () => {
  it.each([
    [
      'a named import repeated in a second react import',
      "import { useRef } from 'react';\nimport { useCallback, useRef } from 'react';\nimport { View } from 'react-native';\n",
      "import { useRef, useCallback } from 'react';\nimport { View } from 'react-native';\n",
    ],
    [
      'the same import line twice',
      "import { useCallback } from 'react';\nimport { useCallback } from 'react';\n",
      "import { useCallback } from 'react';\n",
    ],
    [
      'a default import repeated with named imports',
      "import React from 'react';\nimport React, { useState } from 'react';\n",
      "import React, { useState } from 'react';\n",
    ],
    [
      'a default import merged into the first line of a duplicated module',
      "import React from 'react';\nimport { useState } from 'react';\nimport { useState } from 'react';\n",
      "import React, { useState } from 'react';\n",
    ],
    [
      'a repeated namespace import',
      "import * as Haptics from 'expo-haptics';\nimport * as Haptics from 'expo-haptics';\n",
      "import * as Haptics from 'expo-haptics';\n",
    ],
    [
      'a default and a namespace import of a duplicated module',
      "import React from 'react';\nimport * as All from 'react';\nimport * as All from 'react';\n",
      "import React, * as All from 'react';\n",
    ],
    [
      'aliased specifiers',
      "import { useMemo as memo, useRef } from 'react';\nimport { useRef, useState as state } from 'react';\n",
      "import { useMemo as memo, useRef, useState as state } from 'react';\n",
    ],
    [
      'type-only imports of the same module',
      "import type { ReactNode } from 'react';\nimport type { ReactNode, FC } from 'react';\n",
      "import type { ReactNode, FC } from 'react';\n",
    ],
    [
      'a type-only import merged with a value import',
      "import type { ReactNode } from 'react';\nimport { useState, type ReactNode } from 'react';\n",
      "import { type ReactNode, useState } from 'react';\n",
    ],
    [
      'a type-only specifier that is also imported as a value',
      "import { type ComponentProps } from 'react';\nimport { ComponentProps } from 'react';\n",
      "import { ComponentProps } from 'react';\n",
    ],
    [
      'the leading comment of the first import',
      "// hooks\nimport { useRef } from 'react';\n// more hooks\nimport { useRef, useMemo } from 'react';\n",
      "// hooks\nimport { useRef, useMemo } from 'react';\n// more hooks\n",
    ],
    [
      'double quotes and no semicolons',
      'import { useRef } from "react"\nimport { useRef, useMemo } from "react"\n',
      'import { useRef, useMemo } from "react"\n',
    ],
    [
      'imports of other modules, which stay as written',
      "import { useState } from 'react';\nimport { View } from 'react-native';\nimport { useState } from 'react';\nimport { Text } from 'react-native';\n",
      "import { useState } from 'react';\nimport { View } from 'react-native';\nimport { Text } from 'react-native';\n",
    ],
    [
      'side-effect imports, which stay as written',
      "import 'react-native-gesture-handler';\nimport { useRef } from 'react';\nimport 'react-native-gesture-handler';\nimport { useRef } from 'react';\n",
      "import 'react-native-gesture-handler';\nimport { useRef } from 'react';\nimport 'react-native-gesture-handler';\n",
    ],
    [
      'a duplicate on the same line as other code',
      "import { a } from 'x'; import { a, b } from 'x'; ",
      "import { a, b } from 'x'; ",
    ],
    [
      'Windows line endings',
      "import { a } from 'x';\r\nimport { a } from 'x';\r\n",
      "import { a } from 'x';\r\n",
    ],
  ])('merges %s', (_label, imports, expected) => {
    const repaired = repairDuplicateImports(`${imports}${BODY}`);
    expect(repaired).toBe(`${expected}${BODY}`);
    expect(() => parseProgram(repaired)).not.toThrow();
  });

  it.each([
    ['the same name from different modules', "import { useRef } from 'react';\nimport { useRef } from 'react-native';\n"],
    ['the same local name for different imports', "import { useMemo as use } from 'react';\nimport { useState as use } from 'react';\n"],
    ['a default and a named import with one local name', "import Foo from 'x';\nimport { Foo } from 'x';\n"],
    [
      'two different default names for a duplicated module',
      "import React from 'react';\nimport R from 'react';\nimport { useRef } from 'react';\nimport { useRef } from 'react';\n",
    ],
    [
      'a namespace and named imports of a duplicated module',
      "import * as All from 'react';\nimport { useRef } from 'react';\nimport { useRef } from 'react';\n",
    ],
    ['a type-only default import', "import type Foo from 'x';\nimport type Foo from 'x';\n"],
    ['a comment inside a duplicated import', "import { useRef, // refs\n} from 'react';\nimport { useRef } from 'react';\n"],
    ['import attributes', "import data from './data.json' with { type: 'json' };\nimport data from './data.json' with { type: 'json' };\n"],
    ['a syntax error elsewhere in the file', "import { useRef } from 'react';\nimport { useRef } from 'react';\nexport function A( {\n"],
  ])('leaves the source unchanged for %s', (_label, imports) => {
    const source = `${imports}${BODY}`;
    expect(repairDuplicateImports(source)).toBe(source);
  });

  it.each([
    ['a file without duplicates', "import React, { useState } from 'react';\r\nimport {View,Text} from 'react-native'\n\n\nexport default function A() {  return <View />  }\n"],
    ['two imports of one module that bind different names', "import { useState } from 'react';\nimport { useRef } from 'react';\n"],
    ['a file without imports', BODY],
    ['an empty string', ''],
    ['text that is not code', 'Here is the component you asked for.'],
  ])('returns %s byte for byte', (_label, source) => {
    expect(repairDuplicateImports(source)).toBe(source);
  });

  it('merges only the imports, so a local declaration that clashes with one still fails to compile', () => {
    const source = `import { useRef } from 'react';\nimport { useRef } from 'react';\nconst useRef = 1;\n${BODY}`;
    const repaired = repairDuplicateImports(source);
    expect(repaired).toBe(`import { useRef } from 'react';\nconst useRef = 1;\n${BODY}`);
    expect(() => compileSource(repaired, 'Clash.tsx')).toThrow(/Duplicate declaration "useRef"/);
  });

  it('turns a reply that fails to compile into one that compiles', () => {
    const reply = `import { useCallback } from 'react';
import { useCallback, useState } from 'react';
import { Pressable, Text } from 'react-native';

export function Toggle() {
  const [on, setOn] = useState(false);
  const flip = useCallback(() => setOn((value) => !value), []);
  return <Pressable onPress={flip}><Text>{on ? 'On' : 'Off'}</Text></Pressable>;
}
`;
    expect(() => compileSource(reply, 'Toggle.tsx')).toThrow(/already been declared/);
    const repaired = repairDuplicateImports(reply);
    expect(repaired.split('\n').slice(0, 2)).toEqual([
      "import { useCallback, useState } from 'react';",
      "import { Pressable, Text } from 'react-native';",
    ]);
    expect(compileSource(repaired, 'Toggle.tsx')).toContain('exports.Toggle');
  });
});
