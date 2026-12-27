import { useEffect } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import RegistrationSection from '../components/RegistrationSection';
import { JOIN_CODE_RE, normalizeJoinCode, saveInviteCode } from '../lib/invite';

export default function JoinPage() {
  const code = normalizeJoinCode(useParams().code);
  const valid = JOIN_CODE_RE.test(code);

  useEffect(() => {
    if (valid) saveInviteCode(code);
  }, [code, valid]);

  return valid ? <RegistrationSection inviteCode={code} /> : <Navigate to="/#register" replace />;
}
