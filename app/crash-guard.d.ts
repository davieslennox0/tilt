import type { ComponentType, PropsWithChildren } from 'react'

export function reportCrash(error: unknown, where: string, componentStack?: string | null): void
export function installCrashHandler(): void
export const CrashBoundary: ComponentType<PropsWithChildren>
export const CrashScreen: ComponentType<{ error: Error; onRetry?: () => void }>
