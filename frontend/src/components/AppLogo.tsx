import React from 'react';
import logoSrc from '../assets/logo.png';

interface AppLogoProps {
  size?: number;
  className?: string;
}

export const AppLogo: React.FC<AppLogoProps> = ({
  size = 26,
  className = '',
}) => {
  return (
    <img
      src={logoSrc}
      alt="NGUN-X Logo"
      width={size}
      height={size}
      draggable={false}
      style={{ width: size, height: size }}
      className={`shrink-0 object-contain drop-shadow-[0_1px_2px_rgba(0,0,0,0.25)] ${className}`}
    />
  );
};
