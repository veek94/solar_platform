-- name: stage_amounts_match_invoice
select i.id
from invoices i join invoice_stages s on s.invoice_id = i.id
group by i.id, i.total_kobo
having sum(s.amount_kobo) <> i.total_kobo;

-- name: paid_invoices_have_settled_stages
select i.id
from invoices i join stage_balances b on b.invoice_id = i.id
where i.status = 'paid'
group by i.id
having bool_or(b.balance_kobo > 0);

-- name: reversal_does_not_exceed_receipt
select receipt.id
from payments receipt
left join payments reversal on reversal.reverses_id = receipt.id and reversal.kind = 'reversal'
where receipt.kind = 'receipt'
group by receipt.id, receipt.amount_kobo
having coalesce(sum(reversal.amount_kobo), 0) > receipt.amount_kobo;

-- name: accepted_quote_has_accepted_project
select qv.id
from quote_versions qv
join quotes q on q.id = qv.quote_id
join projects p on p.id = q.project_id
where qv.accepted_at is not null and p.status in ('survey','quoted');
