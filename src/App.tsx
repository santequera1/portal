import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { AuthProvider } from "@/contexts/AuthContext";
import { OrganizationProvider } from "@/contexts/OrganizationContext";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import Login from "./pages/Login";
import Index from "./pages/Index";
import Estudiantes from "./pages/Estudiantes";
import EstudianteDetalle from "./pages/EstudianteDetalle";
import Finanzas from "./pages/Finanzas";
import Personal from "./pages/Personal";
import Academico from "./pages/Academico";
import Asistencia from "./pages/Asistencia";
import Examenes from "./pages/Examenes";
import Calificaciones from "./pages/Calificaciones";
import Configuracion from "./pages/Configuracion";
import Perfil from "./pages/Perfil";
import Calendario from "./pages/Calendario";
import NotFound from "./pages/NotFound";
import Caja from "./pages/Caja";
import Aprobaciones from "./pages/Aprobaciones";
import Reclamos from "./pages/Reclamos";
import Cartera from "./pages/Cartera";
import Control from "./pages/Control";
import Verificar from "./pages/Verificar";
import Matriculas from "./pages/Matriculas";
import Solicitudes from "./pages/Solicitudes";
import Inscripcion from "./pages/Inscripcion";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

const App = () => (
  <AuthProvider>
    <QueryClientProvider client={queryClient}>
      <OrganizationProvider>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <BrowserRouter>
          <Routes>
            <Route path="/login" element={<Login />} />
            {/* Pública: la abre el QR de recibos y certificados */}
            <Route path="/verificar/:code" element={<Verificar />} />
            <Route path="/verificar" element={<Verificar />} />
            {/* Pública: inscripción en línea y consulta del estado */}
            <Route path="/inscripcion" element={<Inscripcion />} />
            <Route path="/inscripcion/estado" element={<Inscripcion />} />
            <Route element={<ProtectedRoute />}>
              <Route path="/" element={<Index />} />
              <Route path="/estudiantes" element={<Estudiantes />} />
              <Route path="/estudiantes/:id" element={<EstudianteDetalle />} />
              <Route path="/finanzas" element={<Finanzas />} />
              <Route path="/personal" element={<Personal />} />
              <Route path="/academico" element={<Academico />} />
              <Route path="/asistencia" element={<Asistencia />} />
              <Route path="/examenes" element={<Examenes />} />
              <Route path="/calificaciones" element={<Calificaciones />} />
              <Route path="/configuracion" element={<Configuracion />} />
              <Route path="/perfil" element={<Perfil />} />
              <Route path="/calendario" element={<Calendario />} />
              <Route path="/caja" element={<Caja />} />
              <Route path="/aprobaciones" element={<Aprobaciones />} />
              <Route path="/reclamos" element={<Reclamos />} />
              <Route path="/cartera" element={<Cartera />} />
              <Route path="/control" element={<Control />} />
              <Route path="/matriculas" element={<Matriculas />} />
              <Route path="/solicitudes" element={<Solicitudes />} />
            </Route>
            <Route path="*" element={<NotFound />} />
          </Routes>
        </BrowserRouter>
      </TooltipProvider>
      </OrganizationProvider>
    </QueryClientProvider>
  </AuthProvider>
);

export default App;
