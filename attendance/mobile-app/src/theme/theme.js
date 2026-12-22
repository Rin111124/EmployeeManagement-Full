export const Theme = {
  colors: {
    background: '#091A30',
    surface: '#162F50',
    onSurface: '#F3F7FF',
    onSurfaceVariant: '#C8DAF0',
    outline: '#859398',
    outlineVariant: '#3C494E',
    
    cyan: {
      primary: '#DCEBFF',
      dim: '#8DBBFF',
      container: '#80B7FF',
      glow: 'rgba(33, 95, 224, 0.35)',
    },
    
    green: {
      primary: '#F5FFF3',
      fixed: '#6EE7B7',
      dim: '#34D399',
      container: '#65E3B0',
      glow: 'rgba(96, 255, 153, 0.8)',
    },
    
    red: {
      primary: '#FFD5D8',
      container: '#FFADB6',
      tertiary: '#FB7185', // Thêm màu đỏ HUD từ code gốc
      glow: 'rgba(255, 51, 102, 0.8)',
    },

    amber: {
      primary: '#FFFBEB',
      container: '#F59E0B',
      dim: '#D97706',
      glow: 'rgba(245, 158, 11, 0.8)',
    }
  },
  
  fonts: {
    sans: 'System', // Plus Jakarta Sans sẽ fallback về System nếu không load font
    mono: 'monospace', // Space Grotesk
  }
};

export const Glows = {
  cyan: {
    shadowColor: '#80B7FF',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.18,
    shadowRadius: 10,
    elevation: 10,
  },
  green: {
    shadowColor: '#6EE7B7',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.18,
    shadowRadius: 10,
    elevation: 10,
  },
  red: {
    shadowColor: '#FB7185',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.18,
    shadowRadius: 10,
    elevation: 10,
  },
  amber: {
    shadowColor: '#F59E0B',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.18,
    shadowRadius: 10,
    elevation: 10,
  }
};
