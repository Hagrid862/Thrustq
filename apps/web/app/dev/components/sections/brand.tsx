'use client';

import { AuthHeading } from '../../../../components/auth-heading';
import { BrandLockup } from '../../../../components/brand-lockup';
import { BrandMark } from '../../../../components/brand-mark';
import { Row, Specimen } from '../specimen';

export default function BrandSection() {
  return (
    <Specimen title="Brand">
      <Row label="mark">
        <BrandMark />
      </Row>
      <Row label="lockup">
        <BrandLockup />
      </Row>
      <Row label="auth heading">
        <AuthHeading body="We send a link to your inbox.">Sign in to Thrustq</AuthHeading>
      </Row>
    </Specimen>
  );
}
