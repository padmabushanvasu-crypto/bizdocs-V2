import { useEffect, useState } from "react";
import { SidebarProvider } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/AppSidebar";
import { MobileNav } from "@/components/MobileNav";
import { NotificationBell } from "@/components/NotificationBell";
import { Outlet, useNavigate, useLocation } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { LogOut, Settings, User, LayoutDashboard, KeyRound, Sun, Moon, Search } from "lucide-react";
import { GlobalSearch, OPEN_GLOBAL_SEARCH_EVENT } from "@/components/GlobalSearch";
import { useTheme } from "@/hooks/useTheme";
import { ChangePasswordDialog } from "@/components/ChangePasswordDialog";
import { FOCUSED_ROLES, FOCUSED_ROLE_REDIRECT, ROLE_LABELS } from "@/lib/roles";
import type { AppRole } from "@/lib/roles";
import { useFeatureFlag } from "@/hooks/useFeatureFlag";
import { AppBreadcrumbs } from "@/components/AppBreadcrumbs";
import { SafePanel } from "@/components/SafePanel";

export function AppLayout() {
  const { user, profile, signOut, role } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const [showChangePassword, setShowChangePassword] = useState(false);
  // New layout switch (off by default, per browser). Also reads ?newux=on|off
  // from the address on every page, so the switch works from anywhere.
  const newUx = useFeatureFlag("newux");

  // Radix dialogs occasionally leave pointer-events: none on document.body
  // (and a data-scroll-locked attribute) when they close mid-navigation —
  // the body then swallows clicks until the next full reload. Clear both on
  // every route change so subsequent pages stay interactive.
  useEffect(() => {
    document.body.style.pointerEvents = "";
    document.body.removeAttribute("data-scroll-locked");
  }, [location.pathname]);

  const isFocused = FOCUSED_ROLES.includes(role as AppRole);
  const isAdminOrFinance = role === 'admin' || role === 'finance';

  const displayName = profile?.full_name || user?.user_metadata?.full_name || user?.user_metadata?.name || null;
  const avatarUrl = profile?.avatar_url || user?.user_metadata?.avatar_url || user?.user_metadata?.picture || null;
  const initials = displayName
    ? displayName.split(" ").map((n: string) => n[0]).join("").toUpperCase().slice(0, 2)
    : user?.email?.slice(0, 2).toUpperCase() ?? "U";

  const handleSignOut = async () => {
    await signOut();
    navigate("/login");
  };

  // Low-stock and overdue-DC are standing conditions, not events — they live on
  // their own pages (Stock Register "Needs Attention" / Follow-Up Tracker
  // "Overdue"), not the bell. The on-load generateStockAlerts/generateOverdueDCAlerts
  // regeneration was removed to stop the notification flood (Notifications Stage 1).

  // Redirect focused roles to their queue on root path
  useEffect(() => {
    if (FOCUSED_ROLES.includes(role as AppRole)) {
      const target = role ? FOCUSED_ROLE_REDIRECT[role] : undefined;
      if (target) {
        const currentPath = window.location.pathname;
        if (currentPath === '/') {
          navigate(target, { replace: true });
        }
      }
    }
  }, [role]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <SidebarProvider>
      <GlobalSearch />
      <div className="h-screen flex w-full overflow-hidden">
        {!isFocused && (
          <div className="hidden md:block print:hidden">
            <AppSidebar />
          </div>
        )}

        <div className="flex-1 flex flex-col min-w-0">
          <header className="h-12 flex items-center justify-between border-b border-border bg-card px-4 shrink-0 print:hidden">
            <div className="flex items-center gap-2">
              <div className="md:hidden flex items-center gap-2 cursor-pointer" onClick={() => navigate('/')}>
                <div
                  className="h-7 w-7 flex items-center justify-center shrink-0"
                  style={{
                    background: 'linear-gradient(135deg, #1D4ED8, #2563EB)',
                    borderRadius: '7px',
                    boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.15)',
                  }}
                >
                  <LayoutDashboard className="h-4 w-4 text-white" />
                </div>
                <span className="font-bold text-foreground" style={{ letterSpacing: '-0.3px' }}>BizDocs</span>
              </div>
              <button
                type="button"
                onClick={() => window.dispatchEvent(new Event(OPEN_GLOBAL_SEARCH_EVENT))}
                className="flex items-center gap-2 h-8 rounded-md border border-border bg-background px-2.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
                title="Search everything (Ctrl K)"
              >
                <Search className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Search…</span>
                <kbd className="hidden md:inline rounded border border-border px-1 text-[10px] font-mono">Ctrl K</kbd>
              </button>
              {isFocused && (
                <span className="text-xs text-muted-foreground border border-border rounded px-1.5 py-0.5 hidden md:inline">
                  {ROLE_LABELS[role as AppRole] ?? role}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 text-muted-foreground hover:text-foreground"
                onClick={toggleTheme}
                title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
              >
                {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </Button>
              <NotificationBell />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="rounded-full h-8 w-8">
                  <Avatar className="h-8 w-8">
                    {avatarUrl && <AvatarImage src={avatarUrl} alt={displayName || "User"} />}
                    <AvatarFallback className="bg-primary text-primary-foreground text-xs font-semibold">{initials}</AvatarFallback>
                  </Avatar>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <div className="px-2 py-2">
                  {displayName && <p className="text-sm font-medium text-foreground">{displayName}</p>}
                  <p className="text-xs text-muted-foreground truncate">{user?.email}</p>
                </div>
                {isAdminOrFinance && (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => navigate("/settings/company")}>
                      <User className="mr-2 h-4 w-4" /> My Profile
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => navigate("/settings")}>
                      <Settings className="mr-2 h-4 w-4" /> Company Settings
                    </DropdownMenuItem>
                  </>
                )}
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => setShowChangePassword(true)}>
                  <KeyRound className="mr-2 h-4 w-4" /> Change Password
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={handleSignOut} className="text-destructive focus:text-destructive">
                  <LogOut className="mr-2 h-4 w-4" /> Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <ChangePasswordDialog open={showChangePassword} onClose={() => setShowChangePassword(false)} />
            </div>
          </header>

          <main className="flex-1 overflow-hidden bg-white">
            <div className="pointer-events-auto h-full overflow-y-auto pb-24">
              {newUx && (
                <SafePanel name="breadcrumb">
                  <AppBreadcrumbs />
                </SafePanel>
              )}
              <Outlet />
            </div>
          </main>
        </div>

        {!isFocused && <div className="print:hidden"><MobileNav /></div>}
      </div>
    </SidebarProvider>
  );
}
