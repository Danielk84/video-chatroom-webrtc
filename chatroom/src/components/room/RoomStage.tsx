'use client';

import { useMemo } from 'react';

import style from '@/components/room/RoomStage.module.css';
import VideoTile from '@/components/video/VideoTile';
import { useRoomClientStore } from '@/stores';

export default function RoomStage() {
  const peers = useRoomClientStore((s) => s.peers);
  const displayName = useRoomClientStore((s) => s.displayName);
  const selfID = useRoomClientStore((s) => s.selfID);
  const isAdmin = useRoomClientStore((s) => s.isAdmin);
  const camera = useRoomClientStore((s) => s.camera);
  const mic = useRoomClientStore((s) => s.mic);
  const screen = useRoomClientStore((s) => s.screen);
  const speaking = useRoomClientStore((s) => s.speaking);
  const activeSpeakerID = useRoomClientStore((s) => s.activeSpeakerID);
  const mediaVersion = useRoomClientStore((s) => s.mediaVersion);
  const localStream = useRoomClientStore((s) => s.localStream);
  const localScreenStream = useRoomClientStore((s) => s.localScreenStream);
  const peerStreams = useRoomClientStore((s) => s.peerStreams);

  const peerList = useMemo(
    () =>
      Object.values(peers).sort((a, b) => {
        if (a.isAdmin !== b.isAdmin) {
          return a.isAdmin ? -1 : 1;
        }
        return a.displayName.localeCompare(b.displayName);
      }),
    [peers],
  );

  const localName = displayName || 'You';
  const localCameraStream = camera ? localStream : null;
  const localScreen = screen ? localScreenStream : null;
  const isLocalSpeaking = Boolean(selfID && activeSpeakerID === selfID);

  return (
    <section className={style.stage} aria-label="Video room">
      <div className={style.grid}>
        {localScreen && (
          <VideoTile
            key="local-screen"
            label={`${localName} · screen`}
            stream={localScreen}
            version={mediaVersion}
            isLocal
            muted
            micOn={mic}
            cameraOn
            speaking={isLocalSpeaking}
            isAdmin={isAdmin}
            variant="screen"
          />
        )}

        {peerList.map((peer) => {
          if (!peer.media.screensharing) {
            return null;
          }
          const stream = peerStreams[peer.peerID]?.screen ?? null;
          if (!stream) {
            return null;
          }
          return (
            <VideoTile
              key={`${peer.peerID}-screen`}
              label={`${peer.displayName} · screen`}
              stream={stream}
              version={mediaVersion}
              micOn={peer.media.audio}
              cameraOn
              speaking={activeSpeakerID === peer.peerID}
              isAdmin={peer.isAdmin}
              variant="screen"
            />
          );
        })}

        <VideoTile
          key="local-camera"
          label={localName}
          stream={localCameraStream}
          version={mediaVersion}
          isLocal
          muted
          cameraOn={camera}
          micOn={mic}
          speaking={isLocalSpeaking}
          isAdmin={isAdmin}
        />

        {peerList.map((peer) => (
          <VideoTile
            key={peer.peerID}
            label={peer.displayName}
            stream={peer.media.video ? (peerStreams[peer.peerID]?.camera ?? null) : null}
            version={mediaVersion}
            cameraOn={peer.media.video}
            micOn={peer.media.audio}
            speaking={activeSpeakerID === peer.peerID || (speaking[peer.peerID] ?? -100) > -55}
            isAdmin={peer.isAdmin}
          />
        ))}
      </div>

      {peerList.length === 0 && (
        <p className={style.empty}>
          You are the only one here. Share the room link from the menu to invite someone.
        </p>
      )}
    </section>
  );
}
