import React, { useEffect, useRef, useState } from 'react';
import { Volume2 } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';

interface AudioPlayerProps {
  blob?: Blob | null;
  src?: string | null;
  compact?: boolean;
}

export const AudioPlayer = React.memo(function AudioPlayer({
  blob,
  src,
  compact = false,
}: AudioPlayerProps) {
  const { t } = useI18n();
  const [url, setUrl] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (blob) {
      const objUrl = URL.createObjectURL(blob);
      setUrl(objUrl);
      return () => {
        URL.revokeObjectURL(objUrl);
      };
    }
    if (src) {
      setUrl(src);
      return undefined;
    }
    setUrl(null);
    setPlaying(false);
    return undefined;
  }, [blob, src]);

  if (!url) return null;

  const togglePlay = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!audioRef.current) return;
    if (playing) {
      audioRef.current.pause();
    } else {
      audioRef.current.play().catch(() => setPlaying(false));
    }
  };

  return (
    <div className="inline-flex items-center">
      <audio
        ref={audioRef}
        src={url}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      />
      <button
        type="button"
        onClick={togglePlay}
        className={`inline-flex items-center gap-1.5 border border-[var(--border-strong)] transition-colors ${
          playing
            ? 'bg-[var(--bg-ink)] text-[var(--text-on-ink)]'
            : 'bg-[var(--bg-elevated)] text-[var(--text-primary)] hover:bg-[var(--bg-surface)]'
        } ${compact ? 'px-2 py-1 text-xs' : 'px-3 py-1.5 text-xs font-mono-swiss uppercase tracking-wider'}`}
        title={t('audioPlayTitle')}
        aria-label={playing ? t('audioStop') : t('audioPlay')}
      >
        <Volume2 className="w-3.5 h-3.5" strokeWidth={1.75} aria-hidden="true" />
        {!compact && <span>{playing ? t('audioStop') : t('audioPlay')}</span>}
      </button>
    </div>
  );
});

interface BlobImageProps {
  blob?: Blob | null;
  src?: string | null;
  alt?: string;
  className?: string;
  onClick?: () => void;
}

export const BlobImage = React.memo(function BlobImage({
  blob,
  src,
  alt,
  className = '',
  onClick,
}: BlobImageProps) {
  const { t } = useI18n();
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (blob) {
      const objUrl = URL.createObjectURL(blob);
      setUrl(objUrl);
      return () => {
        URL.revokeObjectURL(objUrl);
      };
    }
    if (src) {
      if (src.startsWith('/') && !src.startsWith('//')) {
        setUrl(`${import.meta.env.BASE_URL}${src.slice(1)}`);
      } else {
        setUrl(src);
      }
      return undefined;
    }
    setUrl(null);
    return undefined;
  }, [blob, src]);

  if (!url) return null;
  return (
    <img
      src={url}
      alt={alt || t('imageAltDefault')}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onClick={onClick}
      className={className}
    />
  );
});
