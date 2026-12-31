-- Welcome-only activation: no dashboard activity tracking.
revoke execute on function public.retention_email_touch() from authenticated;
