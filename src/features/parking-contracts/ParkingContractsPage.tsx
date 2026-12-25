import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ChevronRight, CircleParking, Euro, FileClock, FileSignature, Plus } from 'lucide-react';
import { PageHeader } from '@/app/PageHeader';
import { FilterChips, SearchField } from '@/components/ListControls';
import { Button } from '@/components/ui/button';
import { Kpi, LocationTabs } from '@/features/rentals/ui';
import { formatEuro } from '@/lib/numbers';
import { cn } from '@/lib/utils';
import type { ParkingContract } from './api';
import { contractStatus, frDate, linesSummary, placesLabel, round2 } from './domain';
import { useParkingContracts } from './hooks';

type Filter = 'all' | 'active' | 'drafts' | 'ended';

const matches = (contract: ParkingContract, filter: Filter) =>
  filter === 'all' ||
  (filter === 'drafts' && contract.drafts > 0) ||
  (filter === 'active' && contract.status !== 'ended') ||
  (filter === 'ended' && contract.status === 'ended');

/** Location de places de parking : contrats, montant mensuel et factures du mois à valider. */
export function ParkingContractsPage() {
  const contracts = useParkingContracts();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const all = useMemo(() => contracts.data ?? [], [contracts.data]);
  const needle = search.trim().toLowerCase();
  const shown = all.filter(
    (contract) =>
      matches(contract, filter) &&
      (!needle ||
        [contract.number, contract.client_name].some((value) => value.toLowerCase().includes(needle))),
  );
  const count = (value: Filter) => all.filter((contract) => matches(contract, value)).length;
  const active = all.filter((contract) => contract.status === 'active');
  const drafts = all.reduce((sum, contract) => sum + contract.drafts, 0);

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'Location' }, { label: 'Parking' }]}
        title="Location de parking"
        actions={
          <Button asChild>
            <Link to="/location/parking/nouveau">
              <Plus /> Nouveau contrat
            </Link>
          </Button>
        }
      />
      <div className="col gap-4">
        <div className="toolbar flex-wrap">
          <LocationTabs />
        </div>
        <ul
          className="kpis max-md:grid-cols-2! max-md:[&_.kpi-v]:text-[20px]!"
          aria-label="Chiffres du parking"
        >
          <Kpi icon={<FileSignature className="i s" />} value={active.length} label="Contrats en cours" />
          <Kpi
            icon={<CircleParking className="i s" />}
            value={active.reduce((sum, contract) => sum + contract.places, 0)}
            label="Places louées"
          />
          <Kpi
            icon={<Euro className="i s" />}
            value={formatEuro(round2(active.reduce((sum, contract) => sum + contract.monthly_ht, 0)))}
            label="Total HT par mois"
          />
          <Kpi
            icon={<FileClock className="i s" />}
            value={drafts}
            label="Factures à valider"
            {...(drafts > 0 ? { tone: 'warn' as const } : {})}
          />
        </ul>
        {drafts > 0 && filter !== 'drafts' && (
          <div className="alert s-warn">
            <FileClock className="i shrink-0" />
            <span className="grow">
              <b>
                {drafts} facture{drafts > 1 ? 's' : ''} de parking à valider
              </b>{' '}
              : préparée{drafts > 1 ? 's' : ''} en brouillon, rien n’est envoyé sans toi.
            </span>
            <Button variant="outline" size="sm" onClick={() => setFilter('drafts')}>
              Voir les contrats
            </Button>
          </div>
        )}
        <div className="toolbar flex-wrap">
          <SearchField
            className="sm:w-[300px]"
            aria-label="Rechercher un contrat de parking"
            placeholder="Client, n° de contrat…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <FilterChips
            label="Statut"
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: 'Tous', count: count('all') },
              { value: 'active', label: 'En cours', count: count('active') },
              { value: 'drafts', label: 'Facture à valider', count: count('drafts') },
              { value: 'ended', label: 'Terminés', count: count('ended') },
            ]}
          />
        </div>

        {contracts.isPending && <p className="text-muted-foreground">Chargement…</p>}
        {contracts.isError && <p className="text-destructive">Impossible de charger les contrats.</p>}
        {contracts.isSuccess && shown.length === 0 && (
          <p className="empty">
            {all.length ? 'Aucun contrat ne correspond.' : 'Aucune place de parking louée pour le moment.'}
          </p>
        )}
        {shown.length > 0 && (
          <div className="card tbl-wrap overflow-x-auto!">
            <table className="tbl" aria-label="Contrats de parking">
              <thead>
                <tr>
                  <th>Contrat</th>
                  <th>Client</th>
                  <th>Places</th>
                  <th>Durée</th>
                  <th>Prochaine facture</th>
                  <th className="r">Par mois HT</th>
                  <th>Statut</th>
                  <th className="w-10">
                    <span className="sr-only">Ouvrir</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {shown.map((contract) => {
                  const status = contractStatus(contract);
                  return (
                    <tr
                      key={contract.id}
                      className="cursor-pointer"
                      onClick={() => void navigate(`/location/parking/${contract.id}`)}
                    >
                      <td>
                        <Link to={`/location/parking/${contract.id}`} className="c2">
                          <b className="num">{contract.number}</b>
                          <span>depuis le {frDate(contract.start_date)}</span>
                        </Link>
                      </td>
                      <td>
                        <span className="c2">
                          <b>{contract.client_name}</b>
                          <span>{contract.client_kind === 'individual' ? 'Particulier' : 'Pro'}</span>
                        </span>
                      </td>
                      <td>
                        <span className="c2">
                          <b>{placesLabel(contract.places)}</b>
                          <span className="num">{linesSummary(contract.lines, formatEuro)}</span>
                        </span>
                      </td>
                      <td>
                        <span className="c2">
                          <b>
                            {contract.duration_months === null
                              ? 'Mois par mois'
                              : `${contract.duration_months} mois`}
                          </b>
                          <span>
                            {contract.end_date
                              ? `jusqu’au ${frDate(contract.end_date)}`
                              : 'tacite reconduction'}
                          </span>
                        </span>
                      </td>
                      <td className="num">{frDate(contract.next_invoice_on)}</td>
                      <td className="r num b">{formatEuro(contract.monthly_ht)}</td>
                      <td>
                        <span className="col items-start gap-1">
                          <span className={cn('badge', status.tone)}>{status.label}</span>
                          {!contract.signed_at && contract.status !== 'ended' && (
                            <span className="hint">Contrat à signer</span>
                          )}
                        </span>
                      </td>
                      <td>
                        <ChevronRight className="i s text-muted-foreground" />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}
