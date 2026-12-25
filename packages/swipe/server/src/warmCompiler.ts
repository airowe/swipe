import { validateVersion, type ValidateResult } from './extract';

const SAMPLE = `import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

type SampleProps = { title: string; tags?: readonly string[] };

export function Sample({ title, tags = [] }: SampleProps) {
  const [open] = useState<boolean>(false);
  return (
    <View style={[styles.card, open && { opacity: 1 }]}>
      <Text>{title}</Text>
      {tags.map((tag) => <Text key={tag}>{\`#\${tag}\`}</Text>)}
    </View>
  );
}

const styles = StyleSheet.create({ card: { padding: 12 } });
`;

// Babel loads its plugins and compiles its own code on first use. Doing that
// while the model workers start keeps it out of the first request.
export function warmCompiler(): ValidateResult {
  return validateVersion({
    code: SAMPLE,
    name: 'Sample',
    allowedImports: ['react', 'react-native'],
    expectedSignature: 'useState(false)',
    filename: 'Sample.tsx',
    originalSource: SAMPLE,
  });
}
