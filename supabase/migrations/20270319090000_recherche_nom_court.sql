-- =============================================================================
-- Recherche : une société au nom court (3 lettres) est trouvée
-- =============================================================================
-- La recherche gardait les 8 premiers clients par ordre alphabétique dont le nom contient la saisie :
-- « SNT » ne sortait jamais, noyé dans les noms qui contiennent ces lettres. Le nom exact passe
-- devant, puis les noms qui commencent par la saisie, puis ceux dont un mot commence par elle.
-- Pareil pour les OR, devis et factures : ceux du client au nom exact d'abord.

do $migration$
declare
  v_def text := pg_get_functiondef('public.global_search(text)'::regprocedure);
  v_pairs text[][] := array[
    array['      select jsonb_agg(to_jsonb(x) order by x.name)
      from (
        select c.id, c.name, c.phone, c.email
',
          '      select jsonb_agg(to_jsonb(x) - ''rank'' order by x.rank, x.name)
      from (
        select c.id, c.name, c.phone, c.email,
               case when c.name_key = v_key then 0
                    when c.name_key like v_key || ''%'' then 1
                    when '' '' || c.name ilike ''% '' || substr(v_like, 2) then 2
                    else 3 end as rank
'],
    array['        order by c.name
        limit 8',
          '        order by rank, c.name
        limit 8'],
    array['        order by r.created_at desc
        limit 8',
          '        order by coalesce(c.name_key = v_key, false) desc, r.created_at desc
        limit 8'],
    array['        order by q.created_at desc
        limit 8',
          '        order by coalesce(c.name_key = v_key, false) desc, q.created_at desc
        limit 8'],
    array['        order by i.created_at desc
        limit 8',
          '        order by coalesce(public.normalize_key(coalesce(i.client_name, c.name)) = v_key, false) desc,
                 i.created_at desc
        limit 8']
  ];
  v_i integer;
begin
  for v_i in 1 .. array_length(v_pairs, 1) loop
    if position(v_pairs[v_i][1] in v_def) = 0 then
      raise exception 'global_search : texte introuvable : %', v_pairs[v_i][1];
    end if;
    v_def := replace(v_def, v_pairs[v_i][1], v_pairs[v_i][2]);
  end loop;
  execute v_def;
end;
$migration$;
