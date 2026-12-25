import type { ComponentType } from 'react';
import { createBrowserRouter, Navigate, type RouteObject } from 'react-router';
import { FullPageMessage } from '@/components/FullPageMessage';
import { LoginPage } from '@/features/auth/LoginPage';
import { RequireAuth } from '@/features/auth/RequireAuth';
import { RequireRole } from '@/features/auth/RequireRole';
import { AppLayout } from './AppLayout';
import { HomePage } from './HomePage';
import { NotFoundPage } from './NotFoundPage';

/**
 * Écran chargé à la demande : chaque écran est un fichier JavaScript séparé, téléchargé
 * la première fois qu'on l'ouvre (le téléphone d'un technicien ne charge jamais la
 * facturation). Le service worker les garde ensuite en cache pour les ouvertures suivantes.
 */
function page<M>(load: () => Promise<M>, name: keyof M & string): RouteObject['lazy'] {
  return async () => ({ Component: (await load())[name] as ComponentType });
}

/** Chaque écran a sa propre URL : le bouton « retour » et les favoris fonctionnent. */
export const routes: RouteObject[] = [
  {
    // Premier affichage d'un écran chargé à la demande (lien ouvert directement, rechargement).
    hydrateFallbackElement: <FullPageMessage />,
    children: [
      { path: '/connexion', element: <LoginPage /> },
      {
        path: '/mot-de-passe/nouveau',
        lazy: page(() => import('@/features/auth/NewPasswordPage'), 'NewPasswordPage'),
      },
      // Lien envoyé au client (devis à signer, facture, espace client) : sans compte.
      {
        path: '/d/:token',
        lazy: page(() => import('@/features/public/PublicDocumentPage'), 'PublicDocumentPage'),
      },
      // Lien de l'e-mail d'échéance : prise de rendez-vous par le client, sans compte.
      {
        path: '/rdv/:token',
        lazy: page(() => import('@/features/public/PublicBookingPage'), 'PublicBookingPage'),
      },
      {
        element: <RequireAuth />,
        children: [
          // Écran atelier (télé) : plein écran, sans menu ; sur la borne ou un poste de la direction.
          {
            element: <RequireRole roles={['direction', 'kiosk']} />,
            children: [
              { path: '/tele', lazy: page(() => import('@/features/workshop-board/TvPage'), 'TvPage') },
            ],
          },
          {
            element: <AppLayout />,
            children: [
              { index: true, element: <HomePage /> },
              {
                element: <RequireRole roles={['direction', 'reception']} />,
                children: [
                  // Agent Direction : aussi pour la réception (lecture seule, mails seulement)
                  {
                    path: '/agent-direction',
                    lazy: page(() => import('@/features/assistant/AssistantPage'), 'AssistantPage'),
                  },
                  // Mails reçus par les boîtes de l'atelier, triés par l'agent
                  {
                    path: '/agent-direction/mails',
                    lazy: page(() => import('@/features/assistant/MailsPage'), 'MailsPage'),
                  },
                  // Agenda personnel de chaque compte du bureau
                  {
                    path: '/agenda',
                    lazy: page(() => import('@/features/agenda/AgendaPage'), 'AgendaPage'),
                  },
                  // Stock des pneus : aussi pour la réception (le reste du stock est à la direction)
                  {
                    path: '/stock/pneumatiques',
                    lazy: page(() => import('@/features/tires/TiresPage'), 'TiresPage'),
                  },
                  {
                    path: '/stock/pneumatiques/:id',
                    lazy: page(() => import('@/features/tires/TirePage'), 'TirePage'),
                  },
                  {
                    path: '/or',
                    lazy: page(() => import('@/features/repair-orders/RepairOrdersPage'), 'RepairOrdersPage'),
                  },
                  {
                    path: '/or/nouveau',
                    lazy: page(
                      () => import('@/features/repair-orders/NewRepairOrderPage'),
                      'NewRepairOrderPage',
                    ),
                  },
                  {
                    path: '/or/:id',
                    lazy: page(() => import('@/features/repair-orders/RepairOrderPage'), 'RepairOrderPage'),
                  },
                  {
                    path: '/planning',
                    lazy: page(() => import('@/features/planning/PlanningPage'), 'PlanningPage'),
                  },
                  {
                    path: '/rendez-vous',
                    lazy: page(() => import('@/features/planning/AppointmentsPage'), 'AppointmentsPage'),
                  },
                  {
                    path: '/clients/nouveau',
                    lazy: page(() => import('@/features/customers/NewClientPage'), 'NewClientPage'),
                  },
                  {
                    path: '/vehicules',
                    lazy: page(() => import('@/features/customers/VehiclesPage'), 'VehiclesPage'),
                  },
                  {
                    path: '/vehicules/echeances',
                    lazy: page(() => import('@/features/customers/DeadlinesPage'), 'DeadlinesPage'),
                  },
                  {
                    path: '/location',
                    lazy: page(() => import('@/features/rentals/RentalsOverviewPage'), 'RentalsOverviewPage'),
                  },
                  {
                    path: '/location/contrats',
                    lazy: page(() => import('@/features/rentals/RentalsPage'), 'RentalsPage'),
                  },
                  {
                    path: '/location/nouvelle',
                    lazy: page(() => import('@/features/rentals/NewRentalPage'), 'NewRentalPage'),
                  },
                  {
                    path: '/location/contrats/:id',
                    lazy: page(() => import('@/features/rentals/RentalPage'), 'RentalPage'),
                  },
                  {
                    path: '/location/contrats/:id/depart',
                    lazy: page(() => import('@/features/rentals/RentalDeparturePage'), 'RentalDeparturePage'),
                  },
                  {
                    path: '/location/contrats/:id/retour',
                    lazy: page(() => import('@/features/rentals/RentalReturnPage'), 'RentalReturnPage'),
                  },
                  {
                    path: '/location/parking',
                    lazy: page(
                      () => import('@/features/parking-contracts/ParkingContractsPage'),
                      'ParkingContractsPage',
                    ),
                  },
                  {
                    path: '/location/parking/nouveau',
                    lazy: page(
                      () => import('@/features/parking-contracts/NewParkingContractPage'),
                      'NewParkingContractPage',
                    ),
                  },
                  {
                    path: '/location/parking/:id',
                    lazy: page(
                      () => import('@/features/parking-contracts/ParkingContractPage'),
                      'ParkingContractPage',
                    ),
                  },
                  {
                    path: '/location/flotte',
                    lazy: page(() => import('@/features/rentals/FleetPage'), 'FleetPage'),
                  },
                  {
                    path: '/location/flotte/nouveau',
                    lazy: page(
                      () => import('@/features/rentals/FleetVehicleFormPage'),
                      'FleetVehicleFormPage',
                    ),
                  },
                  {
                    path: '/location/flotte/:id',
                    lazy: page(() => import('@/features/rentals/FleetVehiclePage'), 'FleetVehiclePage'),
                  },
                  {
                    path: '/location/flotte/:id/modifier',
                    lazy: page(
                      () => import('@/features/rentals/FleetVehicleFormPage'),
                      'FleetVehicleFormPage',
                    ),
                  },
                  {
                    path: '/contrats',
                    lazy: page(() => import('@/features/contracts/ContractsPage'), 'ContractsPage'),
                  },
                  {
                    path: '/garanties',
                    lazy: page(() => import('@/features/warranties/WarrantiesPage'), 'WarrantiesPage'),
                  },
                  {
                    path: '/consignes',
                    lazy: page(() => import('@/features/consignes/ConsignesPage'), 'ConsignesPage'),
                  },
                  {
                    path: '/atelier-en-direct',
                    lazy: page(
                      () => import('@/features/workshop-board/LiveWorkshopPage'),
                      'LiveWorkshopPage',
                    ),
                  },
                ],
              },
              // Devis et factures : le bureau et le comptable ; fiches clients et véhicules, que le
              // comptable lit sans les modifier
              {
                element: <RequireRole roles={['direction', 'reception', 'accountant']} />,
                children: [
                  {
                    path: '/clients',
                    lazy: page(() => import('@/features/customers/ClientsPage'), 'ClientsPage'),
                  },
                  {
                    path: '/clients/:id',
                    lazy: page(() => import('@/features/customers/ClientPage'), 'ClientPage'),
                  },
                  {
                    path: '/vehicules/:id',
                    lazy: page(() => import('@/features/customers/VehiclePage'), 'VehiclePage'),
                  },
                  {
                    path: '/clients/:id/extrait',
                    lazy: page(() => import('@/features/invoices/StatementPage'), 'StatementPage'),
                  },
                  { path: '/devis', lazy: page(() => import('@/features/quotes/QuotesPage'), 'QuotesPage') },
                  {
                    path: '/devis/nouveau',
                    lazy: page(() => import('@/features/quotes/NewQuotePage'), 'NewQuotePage'),
                  },
                  {
                    path: '/devis/:id',
                    lazy: page(() => import('@/features/quotes/QuotePage'), 'QuotePage'),
                  },
                  {
                    path: '/factures',
                    lazy: page(() => import('@/features/invoices/InvoicesPage'), 'InvoicesPage'),
                  },
                  {
                    path: '/factures/avoirs',
                    lazy: page(() => import('@/features/invoices/InvoicesPage'), 'InvoicesPage'),
                  },
                  {
                    path: '/factures/:id',
                    lazy: page(() => import('@/features/invoices/InvoicePage'), 'InvoicePage'),
                  },
                ],
              },
              {
                element: <RequireRole roles={['direction', 'reception', 'technician', 'accountant']} />,
                children: [
                  { path: '/aide', lazy: page(() => import('@/features/help/HelpPage'), 'HelpPage') },
                ],
              },
              // Pointages, congés, relevé d'heures et statistiques financières : le comptable les lit
              {
                element: <RequireRole roles={['direction', 'accountant']} />,
                children: [
                  {
                    path: '/pointages',
                    lazy: page(() => import('@/features/attendance/AttendancePage'), 'AttendancePage'),
                  },
                  {
                    path: '/pointages/conges',
                    lazy: page(() => import('@/features/leave/LeavePage'), 'LeavePage'),
                  },
                  {
                    path: '/pointages/releve',
                    lazy: page(() => import('@/features/attendance/TimesheetPage'), 'TimesheetPage'),
                  },
                  { path: '/pilotage', element: <Navigate to="/pilotage/statistiques" replace /> },
                  {
                    path: '/pilotage/statistiques',
                    lazy: page(() => import('@/features/reporting/StatisticsPage'), 'StatisticsPage'),
                  },
                  {
                    path: '/pilotage/tresorerie',
                    lazy: page(() => import('@/features/reporting/TreasuryPage'), 'TreasuryPage'),
                  },
                  {
                    path: '/pilotage/rentabilite',
                    lazy: page(() => import('@/features/reporting/ProfitabilityPage'), 'ProfitabilityPage'),
                  },
                ],
              },
              {
                element: <RequireRole roles={['technician']} />,
                children: [
                  {
                    path: '/atelier/or/:id',
                    lazy: page(
                      () => import('@/features/workshop/TechRepairOrderPage'),
                      'TechRepairOrderPage',
                    ),
                  },
                ],
              },
              // Ses congés : onglet du bas (technicien, alternant compris), menu « Mes congés » (réception, comptable)
              {
                element: <RequireRole roles={['technician', 'reception', 'accountant']} />,
                children: [
                  {
                    path: '/conges',
                    lazy: page(() => import('@/features/leave/TechLeavePage'), 'TechLeavePage'),
                  },
                ],
              },
              {
                element: <RequireRole roles={['direction']} />,
                children: [
                  { path: '/equipe', lazy: page(() => import('@/features/team/TeamPage'), 'TeamPage') },
                  {
                    path: '/documentation',
                    lazy: page(() => import('@/features/knowledge/KnowledgePage'), 'KnowledgePage'),
                  },
                  // Liens des alertes (cloche)
                  { path: '/equipe/conges', element: <Navigate to="/pointages/conges" replace /> },
                  { path: '/equipe/pointages', element: <Navigate to="/pointages" replace /> },
                  {
                    path: '/reglages',
                    lazy: page(() => import('@/features/settings/SettingsPage'), 'SettingsPage'),
                  },
                  { path: '/stock', element: <Navigate to="/stock/consommables" replace /> },
                  {
                    path: '/stock/consommables',
                    lazy: page(() => import('@/features/catalogs/ConsumablesPage'), 'ConsumablesPage'),
                  },
                  {
                    path: '/stock/pieces',
                    lazy: page(() => import('@/features/catalogs/PartsPage'), 'PartsPage'),
                  },
                  {
                    path: '/stock/pieces/:partId',
                    lazy: page(() => import('@/features/catalogs/PartPage'), 'PartPage'),
                  },
                  {
                    path: '/forfaits',
                    lazy: page(() => import('@/features/catalogs/PackagesPage'), 'PackagesPage'),
                  },
                  // Ancienne adresse (liens gardés) : les forfaits sont passés du stock à l'atelier
                  { path: '/stock/forfaits', element: <Navigate to="/forfaits" replace /> },
                  {
                    path: '/pilotage/performance',
                    lazy: page(() => import('@/features/reporting/PerformancePage'), 'PerformancePage'),
                  },
                  { path: '/pilotage/assistant', element: <Navigate to="/agent-direction" replace /> },
                ],
              },
            ],
          },
        ],
      },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
];

export const createAppRouter = () => createBrowserRouter(routes);
