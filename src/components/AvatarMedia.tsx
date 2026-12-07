"use client";

import React, { useEffect, useRef, useState } from "react";
import { getNetworkHints } from "@/lib/network";

interface AvatarMediaProps {
  priority?: boolean;
}

/**
 * Lightweight animated avatar using looping WebM/MP4 (<160 KB) with static WebP fallback
 * and reduced-motion / intersection-aware playback.
 */
export function AvatarMedia({ priority = false }: AvatarMediaProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [shouldMountVideo, setShouldMountVideo] = useState(priority);
  const [isPlaying, setIsPlaying] = useState(false);

  useEffect(() => {
    const hints = getNetworkHints();
    setReducedMotion(hints.reducedMotion || hints.saveData);

    const mq = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const onChange = () => {
      const next = getNetworkHints();
      setReducedMotion(next.reducedMotion || next.saveData);
    };
    mq?.addEventListener?.("change", onChange);
    return () => mq?.removeEventListener?.("change", onChange);
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          setShouldMountVideo(entry.isIntersecting);
        });
      },
      { rootMargin: "150px" }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !shouldMountVideo || reducedMotion) return;
    video.play().catch(() => {
      // Autoplay fallback: static WebP poster remains visible
    });
    return () => {
      video.pause();
      setIsPlaying(false);
    };
  }, [shouldMountVideo, reducedMotion]);

  return (
    <div ref={containerRef} className="relative w-full h-full rounded-full overflow-hidden">
      <img
        src="/assets/brand/avatar-static.webp"
        alt="Dhairya - Video Editor & Cameraman"
        width={256}
        height={256}
        fetchPriority={priority ? "high" : undefined}
        loading={priority ? "eager" : "lazy"}
        className="w-full h-full object-cover rounded-full"
      />
      {!reducedMotion && shouldMountVideo && (
        <video
          ref={videoRef}
          autoPlay
          muted
          loop
          playsInline
          preload={priority ? "auto" : "metadata"}
          poster="/assets/brand/avatar-static.webp"
          onPlaying={() => setIsPlaying(true)}
          aria-hidden="true"
          className={`absolute inset-0 w-full h-full object-cover rounded-full transition-opacity duration-300 ${
            isPlaying ? "opacity-100" : "opacity-0"
          }`}
        >
          <source src="/assets/brand/avatar.webm" type="video/webm" />
          <source src="/assets/brand/avatar.mp4" type="video/mp4" />
        </video>
      )}
    </div>
  );
}
