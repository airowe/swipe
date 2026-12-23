// The component name of a New screen: PascalCase route words plus `Screen`.
// Shared so the client can name the file Keep writes in a React Navigation app.
export function screenNameForRoute(route: string): string {
  const pascal = route
    .split('-')
    .filter(Boolean)
    .map((word) => `${word[0].toUpperCase()}${word.slice(1)}`)
    .join('');
  if (/^[0-9]/.test(pascal)) return `Route${pascal}Screen`;
  return pascal.endsWith('Screen') ? pascal : `${pascal}Screen`;
}
