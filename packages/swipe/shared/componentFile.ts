// Where a newly inserted component goes when the user does not choose a path.
// Never under app/: Expo Router treats every file there as a route.
export function defaultComponentFile(
  componentName: string,
  input: { parentFile: string; hasSrcDir: boolean },
): string {
  const useSrc = input.hasSrcDir || input.parentFile.startsWith('src/');
  return `${useSrc ? 'src/' : ''}components/${componentName}.tsx`;
}
