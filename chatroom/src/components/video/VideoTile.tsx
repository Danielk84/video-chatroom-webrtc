'use client';

import clsx from 'clsx';
import { useEffect, useState, useRef } from 'react';

import style from '@/components/video/VideoTile.module.css';

type Props = {
  label: string;
  stream: MediaStream | null;
  version: number;
  isLocal?: boolean;
  muted?: boolean;
  cameraOn?: boolean;
  micOn?: boolean;
  speaking?: boolean;
  isAdmin?: boolean;
  variant?: 'camera' | 'screen';
};

function initials(label: string): string {
  return label
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');
}

export default function VideoTile({
  label,
  stream,
  version,
  isLocal = false,
  muted = false,
  cameraOn = true,
  micOn = true,
  speaking = false,
  isAdmin = false,
  variant = 'camera',
}: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [hasVideo, setHasVideo] = useState(false);

  useEffect(() => {
    const video = videoRef.current;
    const source = stream && stream.getTracks().length > 0 ? stream : null;
    if (video && video.srcObject !== source) {
      video.srcObject = source;
    }
    if (!source) {
      setHasVideo(false);
      return;
    }
    const update = () => {
      const live = source.getVideoTracks().some((track) => track.readyState === 'live');
      setHasVideo(live);
      if (live) {
        void video?.play().catch(() => undefined);
      }
    };
    update();
    const tracks = source.getTracks();
    for (const track of tracks) {
      track.addEventListener('mute', update);
      track.addEventListener('unmute', update);
      track.addEventListener('ended', update);
    }
    source.addEventListener('addtrack', update);
    source.addEventListener('removetrack', update);
    return () => {
      for (const track of tracks) {
        track.removeEventListener('mute', update);
        track.removeEventListener('unmute', update);
        track.removeEventListener('ended', update);
      }
      source.removeEventListener('addtrack', update);
      source.removeEventListener('removetrack', update);
    };
  }, [stream, version]);

  const showVideo = hasVideo && (variant === 'screen' || cameraOn);

  return (
    <article
      className={clsx(style.tile, speaking && style.speaking, variant === 'screen' && style.screen)}
    >
      <video
        ref={videoRef}
        className={clsx(
          style.video,
          isLocal && variant === 'camera' && style.mirror,
          !showVideo && style.hidden,
        )}
        autoPlay
        playsInline
        muted={muted || isLocal}
      />
      {!showVideo && (
        <div className={clsx(style.placeholder, isLocal && style.localPlaceholder)}>
          <span className={style.avatar}>{initials(label) || '?'}</span>
          <span className={style.placeholderLabel}>
            {isLocal && !cameraOn ? 'Camera off' : label}
          </span>
        </div>
      )}
      <div className={style.meta}>
        <div className={style.name}>
          <span className={style.nameText}>{label}</span>
          {isAdmin && <span className={style.adminBadge}>host</span>}
          {isLocal && <span className={style.selfBadge}>you</span>}
        </div>
        <div className={style.badges}>
          {variant === 'screen' && <span className={style.badge}>screen</span>}
          <span className={clsx(style.badge, !micOn && style.badgeOff)}>
            {micOn ? 'mic' : 'muted'}
          </span>
          {variant === 'camera' && (
            <span className={clsx(style.badge, !cameraOn && style.badgeOff)}>
              {cameraOn ? 'cam' : 'off'}
            </span>
          )}
        </div>
      </div>
    </article>
  );
}
