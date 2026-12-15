"use client";

import React, { useRef, useEffect, useState } from "react";
import Image from "next/image";
import { Play, VolumeX } from "lucide-react";
import { Project } from "@/data/projects";
import { safeTrack } from "@/lib/analytics";
import { getNetworkHints } from "@/lib/network";

interface VideoCardProps {
  project: Project;
  onSelect: (project: Project) => void;
  activePlayingId?: string | null;
  onActivate?: (id: string | null) => void;
  onVisibilityChange?: (id: string, isVisible: boolean, el: HTMLElement | null) => void;
  isPriority?: boolean;
  layout?: "carousel" | "grid";
}

export function VideoCard({
  project,
  onSelect,
  activePlayingId,
  onActivate,
  onVisibilityChange,
  isPriority = false,
  layout = "grid",
}: VideoCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [isVideoPlaying, setIsVideoPlaying] = useState(false);
  const [hints, setHints] = useState(() => ({
    saveData: false,
    reducedMotion: false,
    isTouch: false,
  }));

  const previewUrl = project.previewSrc || project.sdSrc || project.videoPath;
  const posterUrl = project.posterSm || project.posterPath;
  const isVideo = Boolean(previewUrl || project.hdSrc || project.sdSrc);
  const isVertical = project.aspect === "9:16";

  const previewsDisabled = hints.saveData || hints.reducedMotion;
  const isActive = isVideo && !previewsDisabled && activePlayingId === project.id;

  useEffect(() => {
    const detected = getNetworkHints();
    setHints({
      saveData: detected.saveData,
      reducedMotion: detected.reducedMotion,
      isTouch: detected.isTouch,
    });
  }, []);

  // Touch/mobile IntersectionObserver (>60% visible) to coordinate centered preview
  useEffect(() => {
    const el = cardRef.current;
    if (!el || !onVisibilityChange || !hints.isTouch || previewsDisabled) return;

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          onVisibilityChange(
            project.id,
            entry.isIntersecting && entry.intersectionRatio >= 0.6,
            el
          );
        });
      },
      { threshold: [0.6] }
    );

    observer.observe(el);
    return () => {
      observer.disconnect();
      onVisibilityChange(project.id, false, null);
    };
  }, [project.id, hints.isTouch, previewsDisabled, onVisibilityChange]);

  // Mount & play ONLY when active; release src & abort network on deactivate/unmount
  useEffect(() => {
    const video = videoRef.current;
    if (!isActive || !video) {
      setIsVideoPlaying(false);
      return;
    }

    video.play().catch(() => {
      // Autoplay fallback
    });

    return () => {
      video.pause();
      video.removeAttribute("src");
      video.load();
      setIsVideoPlaying(false);
    };
  }, [isActive]);

  // Cleanup hover intent timer on unmount
  useEffect(() => {
    return () => {
      if (hoverTimerRef.current) {
        clearTimeout(hoverTimerRef.current);
      }
    };
  }, []);

  const handleMouseEnter = () => {
    if (hints.isTouch || previewsDisabled) return;
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = setTimeout(() => {
      onActivate?.(project.id);
    }, 120);
  };

  const handleMouseLeave = () => {
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    if (!hints.isTouch && activePlayingId === project.id) {
      onActivate?.(null);
    }
  };

  const handleClick = () => {
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    onActivate?.(null);
    safeTrack("video_open", { category: project.category });
    onSelect(project);
  };

  return (
    <div
      ref={cardRef}
      onClick={handleClick}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className={`group relative rounded-2xl overflow-hidden cursor-pointer bg-[#050B2E]/60 border border-white/[0.08] transition-all duration-200 hover:-translate-y-0.5 active:scale-[0.99] hover:border-accent hover:shadow-[0_0_28px_rgba(34,211,238,0.35)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent shrink-0 select-none ${
        isVertical
          ? "w-[240px] sm:w-[280px] aspect-[9/16]"
          : layout === "carousel"
            ? "w-[min(76vw,460px)] aspect-[16/9]"
            : "w-full aspect-[16/9]"
      }`}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          handleClick();
        }
      }}
      aria-label={`View ${project.title}`}
    >
      {/* Optimized Poster via next/image with blur placeholder */}
      <div className="absolute inset-0 w-full h-full bg-[#030712] overflow-hidden">
        <Image
          src={posterUrl}
          alt={project.title}
          fill
          sizes={
            isVertical
              ? "(max-width: 640px) 240px, 280px"
              : "(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
          }
          placeholder={project.blurDataURL ? "blur" : "empty"}
          blurDataURL={project.blurDataURL}
          priority={isPriority}
          loading={isPriority ? "eager" : "lazy"}
          fetchPriority={isPriority ? "high" : undefined}
          className={`object-cover transition-all duration-500 ease-out group-hover:scale-[1.03] ${
            isVideoPlaying ? "opacity-0" : "opacity-100"
          }`}
        />
      </div>

      {/* Single Active Preview Video Element (Mounted ONLY while active, fades in after playing event) */}
      {isActive && previewUrl && (
        <video
          ref={videoRef}
          src={previewUrl}
          poster={posterUrl}
          muted
          loop
          playsInline
          autoPlay
          preload="auto"
          onPlaying={() => setIsVideoPlaying(true)}
          className={`absolute inset-0 w-full h-full object-cover transition-opacity duration-300 ${
            isVideoPlaying ? "opacity-100" : "opacity-0"
          }`}
        />
      )}

      {/* Gradient Overlays */}
      <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/25 to-black/30 opacity-80 group-hover:opacity-90 transition-opacity pointer-events-none" />

      {/* Top Bar Badges */}
      <div className="absolute top-3 left-3 right-3 flex items-center justify-between z-10 pointer-events-none">
        <span className="text-[10px] font-semibold tracking-wider uppercase px-2.5 py-1 rounded-full bg-black/70 border border-white/10 text-zinc-300 backdrop-blur-md">
          {project.category}
        </span>

        {/* Hover Volume / Status Indicator */}
        <div
          className={`p-1.5 rounded-full bg-black/70 border border-white/10 backdrop-blur-md transition-all ${
            isVideoPlaying
              ? "text-accent border-accent/40"
              : "text-zinc-400 opacity-60 group-hover:opacity-100"
          }`}
        >
          <VolumeX className="w-3 h-3" />
        </div>
      </div>

      {/* Center Action Button Reveal with neon cyan glow */}
      <div className="absolute inset-0 flex items-center justify-center z-10 pointer-events-none">
        <div className="w-12 h-12 rounded-full bg-accent text-black flex items-center justify-center transform scale-75 opacity-0 group-hover:opacity-100 group-hover:scale-100 transition-all duration-300 shadow-xl shadow-accent/40">
          <Play className="w-5 h-5 fill-black ml-0.5 text-black" />
        </div>
      </div>

      {/* Bottom Information Details */}
      <div className="absolute bottom-0 left-0 right-0 p-4 sm:p-5 z-10 flex flex-col justify-end pointer-events-none">
        <div className="flex items-center gap-2 text-[10px] font-mono text-zinc-400 mb-1">
          <span className="text-accent font-semibold">{project.aspect}</span>
          <span>•</span>
          <span>{project.duration}</span>
          <span>•</span>
          <span>{project.resolution}</span>
        </div>

        <h3 className="text-sm sm:text-base font-bold text-white tracking-tight line-clamp-2 group-hover:text-accent transition-colors drop-shadow-sm">
          {project.title}
        </h3>

        {/* Tags */}
        <div className="mt-2 flex flex-wrap gap-1.5 opacity-80 group-hover:opacity-100 transition-opacity">
          {project.tags.slice(0, 2).map((tag) => (
            <span
              key={tag}
              className="text-[9px] uppercase tracking-wider text-zinc-400 bg-white/[0.05] px-2 py-0.5 rounded border border-white/5 backdrop-blur-sm"
            >
              {tag}
            </span>
          ))}
          <span className="text-[9px] font-mono text-zinc-400 ml-auto">
            {project.sizeFormatted}
          </span>
        </div>
      </div>
    </div>
  );
}
