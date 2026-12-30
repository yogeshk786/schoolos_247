import type { StaticImageData } from 'next/image';

/**
 * A picture that shows something at once: a tiny blurred copy comes with the page, the sharp one follows.
 * The files carry their contents in their name, so a browser keeps them and never asks again.
 */
export default function Shot({
  big,
  small,
  alt,
  sizes,
  first,
  ...rest
}: {
  big: StaticImageData;
  small?: StaticImageData;
  alt: string;
  sizes?: string;
  /** On screen as soon as the page opens. */
  first?: boolean;
  className?: string;
  'aria-hidden'?: boolean;
}) {
  return (
    // The files are already the right size, so the picture service would only add a wait.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={big.src}
      srcSet={small && `${small.src} ${small.width}w, ${big.src} ${big.width}w`}
      sizes={small && sizes}
      width={big.width}
      height={big.height}
      alt={alt}
      loading={first ? 'eager' : 'lazy'}
      decoding="async"
      style={first ? undefined : { backgroundImage: `url(${big.blurDataURL})`, backgroundSize: '100% 100%' }}
      {...rest}
    />
  );
}
