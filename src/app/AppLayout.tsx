import { useState } from 'react';
import { Link, NavLink, Outlet, useMatch, useNavigation } from 'react-router';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { CalendarDays, CircleHelp, LogOut, Menu, Moon, Sun, Wrench } from 'lucide-react';
import { signOut } from '@/features/auth/api';
import { ROLE_LABELS } from '@/features/auth/roles';
import { RoleSwitch, TechnicianViewBanner } from '@/features/auth/RoleSwitch';
import { useProfile } from '@/features/auth/useProfile';
import { PushBanner } from '@/features/push/PushBanner';
import { GlobalSearch } from '@/features/search/GlobalSearch';
import { setTheme, useTheme } from '@/lib/theme';
import { cn } from '@/lib/utils';
import { useNavHistoryTracker } from './nav-history';
import { PageHeaderSlotContext } from './page-header-slot';
import { Sidebar } from './Sidebar';

/** Fine barre sous la barre de titre pendant le chargement d'un écran (première ouverture). */
function LoadingBar() {
  const navigation = useNavigation();
  if (navigation.state !== 'loading') return null;
  return (
    <div
      role="progressbar"
      aria-label="Chargement de l’écran"
      className="absolute inset-x-0 bottom-0 h-0.5 animate-pulse bg-primary"
    />
  );
}

function MobileBrand({ subtitle }: { subtitle: string }) {
  return (
    <Link to="/" className="flex items-center gap-2.5" aria-label="Accueil">
      <img src="/icons/icon-192.png" alt="" className="size-[34px] rounded-lg bg-white p-0.5" />
      <span className="flex flex-col">
        <b className="text-[15px] leading-tight font-bold tracking-[-0.01em]">RTS Atelier</b>
        <span className="hint text-[11px]">{subtitle}</span>
      </span>
    </Link>
  );
}

/** Bureau : barre latérale (menu déroulant sur téléphone), barre de titre de la page, contenu. */
function OfficeLayout() {
  const { data: profile } = useProfile();
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <div className="flex min-h-dvh">
      <Sidebar className="sticky top-0 hidden h-dvh lg:flex print:hidden" />
      <div className="flex min-w-0 flex-1 flex-col lg:my-2 lg:mr-2 lg:min-h-[calc(100dvh-1rem)] lg:overflow-clip lg:rounded-xl lg:border lg:bg-card">
        <header className="mbar sticky top-[env(safe-area-inset-top)] z-30 lg:hidden print:hidden">
          <MobileBrand subtitle={profile ? ROLE_LABELS[profile.role] : ''} />
          <div className="row gap-1.5">
            <GlobalSearch variant="icon" />
            <button type="button" className="ibtn" aria-label="Se déconnecter" onClick={() => void signOut()}>
              <LogOut className="size-[18px]" />
            </button>
            <DialogPrimitive.Root open={menuOpen} onOpenChange={setMenuOpen}>
              <DialogPrimitive.Trigger className="ibtn" aria-label="Menu">
                <Menu className="size-[18px]" />
              </DialogPrimitive.Trigger>
              <DialogPrimitive.Portal>
                <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-[rgba(12,14,12,.42)] duration-200 data-[state=closed]:animate-out data-[state=closed]:duration-150 data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 dark:bg-black/60" />
                <DialogPrimitive.Content
                  aria-describedby={undefined}
                  className="fixed inset-y-0 left-0 z-50 flex duration-240 ease-(--ease-out) outline-none data-[state=closed]:animate-out data-[state=closed]:duration-150 data-[state=closed]:slide-out-to-left data-[state=open]:animate-in data-[state=open]:slide-in-from-left"
                >
                  <DialogPrimitive.Title className="sr-only">Menu</DialogPrimitive.Title>
                  <Sidebar
                    className="h-dvh max-w-[85vw] pt-[env(safe-area-inset-top)]"
                    onNavigate={() => setMenuOpen(false)}
                  />
                </DialogPrimitive.Content>
              </DialogPrimitive.Portal>
            </DialogPrimitive.Root>
          </div>
        </header>
        <div ref={setSlot} className="relative z-20 lg:sticky lg:top-0 print:hidden">
          <LoadingBar />
        </div>
        <main className="flex flex-1 flex-col gap-5 px-4 pt-5 pb-8 lg:px-7 lg:pt-6">
          {profile && <PushBanner />}
          <PageHeaderSlotContext.Provider value={slot}>
            <Outlet />
          </PageHeaderSlotContext.Provider>
        </main>
      </div>
    </div>
  );
}

/** Technicien : appli de téléphone, barre du haut et onglets en bas. */
function TechnicianLayout() {
  const theme = useTheme();
  const { data: profile } = useProfile();
  const tab = ({ isActive }: { isActive: boolean }) => cn(isActive && 'on');
  // La fiche OR a sa propre barre du haut (retour, plaque, statut).
  const onOrder = useMatch('/atelier/or/:id') !== null;
  return (
    <div className="flex min-h-dvh flex-col">
      <header
        className={cn('mbar sticky top-[env(safe-area-inset-top)] z-30 print:hidden', onOrder && 'hidden')}
      >
        <MobileBrand subtitle="Technicien" />
        <div className="flex items-center gap-1.5">
          {profile && <RoleSwitch profile={profile} className="ibtn" />}
          <button
            type="button"
            className="ibtn"
            aria-label={theme === 'dark' ? 'Passer en thème clair' : 'Passer en thème sombre'}
            onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
          >
            {theme === 'dark' ? <Sun className="size-[18px]" /> : <Moon className="size-[18px]" />}
          </button>
          <button type="button" className="ibtn" aria-label="Se déconnecter" onClick={() => void signOut()}>
            <LogOut className="size-[18px]" />
          </button>
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-3 px-4 pt-3.5 pb-28">
        {profile && <TechnicianViewBanner profile={profile} />}
        <PushBanner />
        <Outlet />
      </main>
      <nav className="tabbar print:hidden" aria-label="Navigation">
        <NavLink to="/" end className={tab}>
          <Wrench className="size-[22px]" />
          Mes OR
        </NavLink>
        <NavLink to="/conges" className={tab}>
          <CalendarDays className="size-[22px]" />
          Congés
        </NavLink>
        <NavLink to="/aide" className={tab}>
          <CircleHelp className="size-[22px]" />
          Aide
        </NavLink>
      </nav>
    </div>
  );
}

/** Coquille de l'appli connectée, selon le profil. */
export function AppLayout() {
  useNavHistoryTracker();
  const { data: profile } = useProfile();
  if (profile?.role === 'technician') return <TechnicianLayout />;
  // Bornes (pointage, signature) : plein écran, sans menu.
  if (profile?.role === 'kiosk' || profile?.role === 'kiosk_signature') {
    return (
      <main className="min-h-dvh">
        <Outlet />
      </main>
    );
  }
  return <OfficeLayout />;
}
