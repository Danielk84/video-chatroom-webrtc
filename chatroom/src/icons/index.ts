'use client';

import dynamic from 'next/dynamic';

const icons = {
  controlBar: {
    menu: dynamic(() => import('@/icons/control-bar/menu-icon')),
    closeMenu: dynamic(() => import('@/icons/control-bar/close-menu-icon')),
    videoCamera: dynamic(() => import('@/icons/control-bar/video-camera-icon')),
    closeVideoCamera: dynamic(() => import('@/icons/control-bar/close-video-camera-icon')),
    mic: dynamic(() => import('@/icons/control-bar/mic-icon')),
    closeMic: dynamic(() => import('@/icons/control-bar/close-mic-icon')),
    connecting: dynamic(() => import('@/icons/control-bar/connecting-icon')),
    connected: dynamic(() => import('@/icons/control-bar/connected-icon')),
    disconnect: dynamic(() => import('@/icons/control-bar/disconnect-icon')),
    exit: dynamic(() => import('@/icons/control-bar/exit-icon')),
    screenShare: dynamic(() => import('@/icons/control-bar/screen-share-icon')),
    chat: dynamic(() => import('@/icons/control-bar/chat-icon')),
  },
} as const;

export default icons;
