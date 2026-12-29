import { MainLayout } from "@/components/layout/MainLayout";
import { StatCard } from "@/components/dashboard/StatCard";
import { RecentActivity } from "@/components/dashboard/RecentActivity";
import { QuickActions } from "@/components/dashboard/QuickActions";
import { UpcomingEvents } from "@/components/dashboard/UpcomingEvents";
import { AttendanceChart } from "@/components/dashboard/AttendanceChart";
import { FinanceChart } from "@/components/dashboard/FinanceChart";
import { StudentDistribution } from "@/components/dashboard/StudentDistribution";
import { PendingFees } from "@/components/dashboard/PendingFees";
import { Skeleton } from "@/components/ui/skeleton";
import { useDashboardStats } from "@/hooks/useDashboard";
import { useOrganization } from "@/contexts/OrganizationContext";
import { useAuth } from "@/contexts/AuthContext";
import { can, formatDate } from "@/lib/finance";
import { shortName } from "@/components/layout/navigation";
import {
  GraduationCap,
  Users,
  CreditCard,
  TrendingUp,
  Calendar,
} from "lucide-react";

const formatCurrency = (value: number) => {
  return `$${value.toLocaleString("es-CO", { maximumFractionDigits: 0 })}`;
};

const greeting = (h: number) => (h < 12 ? "Buenos días" : h < 19 ? "Buenas tardes" : "Buenas noches");
const today = () => {
  const s = new Date().toLocaleDateString("es-CO", { weekday: "long", day: "numeric", month: "long" });
  return s.charAt(0).toUpperCase() + s.slice(1);
};

export default function Index() {
  const { data: stats, isLoading } = useDashboardStats();
  const { selectedOrg } = useOrganization();
  const { user } = useAuth();
  // Las cifras de dinero solo para quien ve finanzas (el servidor tampoco las envia)
  const showFinance = can(user?.role, "FIN_VIEW") && !stats?.financeHidden;
  const firstName = shortName(user?.name).split(" ")[0];
  const period = stats?.currentPeriod;

  return (
    <MainLayout>
      <div className="space-y-6 animate-fade-in">
        {/* Page Header */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h1 className="text-2xl md:text-3xl font-heading font-bold text-foreground">
              {greeting(new Date().getHours())}{firstName && firstName !== "Usuario" ? `, ${firstName}` : ""}
            </h1>
            <p className="text-muted-foreground mt-1">
              {today()} · {selectedOrg?.name || "Todas las instituciones"}
            </p>
          </div>
          <div className="flex items-center gap-3 rounded-xl border border-border bg-card px-4 py-2.5">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary/[0.08] text-primary">
              <Calendar className="h-[18px] w-[18px]" />
            </span>
            {isLoading ? (
              <Skeleton className="h-8 w-40" />
            ) : period ? (
              <div className="leading-tight">
                <p className="text-sm font-semibold text-foreground">{/^periodo/i.test(period.name) ? period.name : `Periodo ${period.name}`}</p>
                <p className="text-xs text-muted-foreground">
                  {period.type === "SEMESTRAL" ? "Semestre" : "Año"} · {formatDate(period.startDate, { day: "numeric", month: "short" })} a {formatDate(period.endDate, { day: "numeric", month: "short", year: "numeric" })}
                </p>
              </div>
            ) : (
              <div className="leading-tight">
                <p className="text-sm font-semibold text-foreground">{stats?.academicSession || "Sin periodo"}</p>
                <p className="text-xs text-muted-foreground">Periodo académico</p>
              </div>
            )}
          </div>
        </div>

        {/* Stats Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {isLoading ? (
            Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="stat-card">
                <div className="flex items-start justify-between">
                  <div className="space-y-2">
                    <Skeleton className="h-4 w-24" />
                    <Skeleton className="h-8 w-16" />
                    <Skeleton className="h-3 w-20" />
                  </div>
                  <Skeleton className="h-12 w-12 rounded-xl" />
                </div>
              </div>
            ))
          ) : (
            <>
              <StatCard
                title="Estudiantes activos"
                value={stats?.totalStudents?.toLocaleString("es-CO") || "0"}
                subtitle={
                  period && stats?.enrolledInPeriod != null
                    ? `${stats.enrolledInPeriod} matriculados en ${period.name}`
                    : undefined
                }
                icon={GraduationCap}
              />
              <StatCard
                title="Personal activo"
                value={String(stats?.activeStaff || 0)}
                subtitle={stats?.teacherCount === 1 ? "1 docente" : `${stats?.teacherCount || 0} docentes`}
                icon={Users}
              />
              {showFinance && (
              <StatCard
                title="Ingresos del mes"
                value={formatCurrency(stats?.monthlyIncome || 0)}
                subtitle={
                  stats?.incomeGrowth
                    ? `${stats.incomeGrowth > 0 ? "+" : ""}${stats.incomeGrowth.toFixed(1)}% vs mes anterior`
                    : undefined
                }
                icon={CreditCard}
                trend={
                  stats?.incomeGrowth !== undefined
                    ? { value: Math.abs(stats.incomeGrowth), isPositive: stats.incomeGrowth >= 0 }
                    : undefined
                }
                variant="gradient"
              />
              )}
              <StatCard
                title="Asistencia de hoy"
                value={`${stats?.attendanceToday?.percentage?.toFixed(1) || 0}%`}
                subtitle={`${stats?.attendanceToday?.present || 0} de ${stats?.attendanceToday?.total || 0} estudiantes`}
                icon={TrendingUp}
              />
            </>
          )}
        </div>

        {/* Main Content Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Left Column - 2/3 width */}
          <div className="lg:col-span-2 space-y-6">
            <AttendanceChart
              data={stats?.attendanceWeekly}
              isLoading={isLoading}
            />
            {showFinance && (
              <FinanceChart
                data={stats?.financeMonthly}
                monthlyIncome={stats?.monthlyIncome}
                monthlyExpense={stats?.monthlyExpense}
                isLoading={isLoading}
              />
            )}
          </div>

          {/* Right Column - 1/3 width */}
          <div className="space-y-6">
            <QuickActions stats={stats} />
            <StudentDistribution data={stats?.studentDistribution} />
          </div>
        </div>

        {/* Bottom Row */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {showFinance && (
            <div className="lg:col-span-1">
              <PendingFees data={stats?.pendingFees} />
            </div>
          )}
          <div className="lg:col-span-1">
            <UpcomingEvents data={stats?.upcomingEvents} />
          </div>
          {showFinance && (
            <div className="lg:col-span-1">
              <RecentActivity data={stats?.recentActivity} />
            </div>
          )}
        </div>
      </div>
    </MainLayout>
  );
}
