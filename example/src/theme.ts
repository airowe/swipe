export type Theme = {
  colors: {
    background: string;
    surface: string;
    surfaceAlt: string;
    text: string;
    textMuted: string;
    accent: string;
    accentText: string;
    border: string;
  };
  spacing: {
    xs: number;
    sm: number;
    md: number;
    lg: number;
    xl: number;
  };
  radius: {
    sm: number;
    card: number;
    lg: number;
  };
};

export const theme: Theme = {
  colors: {
    background: '#FAFAF9',
    surface: '#FFFFFF',
    surfaceAlt: '#F3F4F6',
    text: '#111827',
    textMuted: '#4B5563',
    accent: '#FF5A1F',
    accentText: '#FFFFFF',
    border: '#E5E7EB',
  },
  spacing: {
    xs: 4,
    sm: 8,
    md: 12,
    lg: 16,
    xl: 24,
  },
  radius: {
    sm: 8,
    card: 12,
    lg: 16,
  },
};
