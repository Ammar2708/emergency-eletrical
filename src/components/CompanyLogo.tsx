import { Image } from 'react-native';

const logo = require('../../assets/logo-mark.png');

export function CompanyLogo({ size }: { size: number }) {
  return (
    <Image
      source={logo}
      resizeMode="contain"
      fadeDuration={0}
      accessible={false}
      aria-hidden
      style={{ width: size, height: size, borderRadius: size / 5 }}
    />
  );
}
