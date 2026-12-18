import { LegalPage } from "./LegalPage";

const email = "support@legacyrx.net";
const subject = "Privacy Request";
const emailLink = (
  <a
    className="underline underline-offset-2"
    href={`mailto:${email}?subject=${encodeURIComponent(subject)}`}
  >
    {email}
  </a>
);

function PrivacyContact() {
  return (
    <div className="wrap-anywhere">
      <strong>LegacyRX — Privacy Department</strong>
      <p className="my-2">
        Email: {emailLink}
        <br />
        Subject: {subject}
      </p>
      <p className="mb-0">
        We will respond to verified privacy requests within the timeframes required by applicable
        law.
      </p>
    </div>
  );
}

export function PrivacyPolicy() {
  return (
    <LegalPage
      title="LegacyRX Privacy Policy"
      effectiveDate="December 18, 2026"
      contact={<PrivacyContact />}
    >
      <div className="wrap-anywhere [&_ul]:mb-4 [&_ul]:list-disc [&_li]:my-1">
        <h2>1. Introduction</h2>

        <p>
          LegacyRX (“LegacyRX,” “we,” “us,” or “our”) respects your privacy and is committed to
          protecting your personal and health information.
        </p>

        <p>
          This Privacy Policy explains how we collect, use, disclose, retain, and protect
          information when you visit our website, create an account, purchase services, participate
          in telehealth consultations, or communicate with our customer support team.
        </p>

        <p>
          LegacyRX facilitates access to telehealth services provided by independent licensed
          healthcare professionals and prescription fulfillment through participating pharmacies.
        </p>

        <h2>2. Information We Collect</h2>

        <p>
          Depending on your use of our services, we or our authorized service providers may collect
          the following information:
        </p>

        <h3>Personal information</h3>

        <ul>
          <li>Full name</li>
          <li>Date of birth</li>
          <li>Email address</li>
          <li>Telephone number</li>
          <li>Billing and shipping addresses</li>
          <li>Account credentials</li>
          <li>Identity verification information</li>
        </ul>

        <h3>Health and medical information</h3>

        <ul>
          <li>Medical history</li>
          <li>Current medications</li>
          <li>Allergies</li>
          <li>Health conditions</li>
          <li>Height and weight</li>
          <li>Medical intake questionnaire responses</li>
          <li>Laboratory results, when applicable</li>
          <li>Prescription and treatment information</li>
          <li>Communications with healthcare providers</li>
        </ul>

        <h3>Payment and transaction information</h3>

        <ul>
          <li>Order history</li>
          <li>Payment status</li>
          <li>Billing information</li>
          <li>Refund and cancellation history</li>
          <li>Subscription information, when applicable</li>
        </ul>

        <p>
          Payments are processed through authorized third-party payment processors, including
          Stripe. LegacyRX does not intend to store complete payment card numbers or card security
          codes on its own systems.
        </p>

        <h3>Technical information</h3>

        <ul>
          <li>IP address</li>
          <li>Browser and device information</li>
          <li>Website activity</li>
          <li>Cookies and session information</li>
          <li>Security and authentication logs</li>
        </ul>

        <h2>3. How We Use Your Information</h2>

        <p>We may use your information to:</p>

        <ul>
          <li>Create and manage your patient account.</li>
          <li>Facilitate telehealth consultations.</li>
          <li>Coordinate medical intake and clinician review.</li>
          <li>Process orders, payments, cancellations, and refunds.</li>
          <li>Facilitate prescription fulfillment and delivery.</li>
          <li>Provide customer support.</li>
          <li>Send order confirmations and treatment-related notifications.</li>
          <li>Provide refill reminders and subscription management services.</li>
          <li>Verify identity and prevent fraud.</li>
          <li>Maintain platform security.</li>
          <li>Comply with applicable legal and regulatory obligations.</li>
          <li>Improve our website and services.</li>
          <li>Send promotional communications where permitted and with appropriate consent.</li>
        </ul>

        <p>
          We do not use protected health information for marketing purposes without authorization
          when such authorization is required by law.
        </p>

        <h2>4. Telehealth Providers and Medical Services</h2>

        <p>
          LegacyRX works with independent healthcare providers and telehealth technology partners,
          including Beluga Health, to facilitate access to medical services.
        </p>

        <p>
          Healthcare professionals independently determine whether treatment is medically
          appropriate, including medication selection, dosage, eligibility, and ongoing treatment
          requirements.
        </p>

        <p>
          Medical information may be collected directly by healthcare providers through their
          designated medical intake systems.
        </p>

        <p>
          Healthcare providers may maintain separate privacy policies and Notices of Privacy
          Practices governing their handling of medical information.
        </p>

        <p>
          LegacyRX does not guarantee that completing a medical intake or purchasing a service will
          result in a prescription.
        </p>

        <h2>5. HIPAA and Health Information</h2>

        <p>
          Certain health information collected or maintained in connection with your treatment may
          constitute Protected Health Information (“PHI”) under the Health Insurance Portability and
          Accountability Act of 1996 (“HIPAA”).
        </p>

        <p>
          Where LegacyRX acts as a HIPAA-covered entity or business associate, we will handle PHI in
          accordance with applicable HIPAA requirements.
        </p>

        <p>
          We will enter into Business Associate Agreements with applicable service providers when
          legally required.
        </p>

        <p>
          Not all information collected through our website is necessarily subject to HIPAA. Other
          federal and state privacy laws may apply to such information.
        </p>

        <p>
          Where applicable, your healthcare provider’s Notice of Privacy Practices explains
          additional rights concerning your medical records and protected health information.
        </p>

        <h2>6. Consumer Health Data Privacy</h2>

        <p>
          Consumer health data may include information that identifies or reasonably relates to your
          physical or mental health, medical conditions, medications, treatment interests, or
          healthcare services.
        </p>

        <p>
          We may collect consumer health data directly from you, authorized healthcare providers,
          participating pharmacies, and technology systems used to deliver our services.
        </p>

        <p>
          We collect and use this information to provide requested services, coordinate treatment,
          facilitate prescription fulfillment, maintain security, and comply with applicable law.
        </p>

        <p>
          We obtain consent for the collection or sharing of consumer health data when required by
          applicable law.
        </p>

        <p>LegacyRX does not sell consumer health data.</p>

        <p>
          We do not use geofencing around healthcare facilities to identify individuals seeking
          healthcare services or deliver prohibited health-related advertising.
        </p>

        <p>Depending on your state of residence, you may have the right to:</p>

        <ul>
          <li>Confirm whether we collect or share your consumer health data.</li>
          <li>Access your consumer health data.</li>
          <li>Obtain information about third parties with whom your data has been shared.</li>
          <li>Withdraw consent.</li>
          <li>Request deletion of your consumer health data.</li>
          <li>Appeal a denied privacy request.</li>
        </ul>

        <p>Requests may be submitted to {emailLink}.</p>

        <p>
          Where required, LegacyRX will provide additional state-specific consumer health privacy
          notices and consent mechanisms.
        </p>

        <h2>7. How We Share Information</h2>

        <p>
          We may disclose information to authorized third parties when necessary to provide services
          or comply with applicable law.
        </p>

        <p>These parties may include:</p>

        <h3>Healthcare providers and telehealth partners</h3>

        <p>
          Independent licensed clinicians and telehealth technology providers responsible for
          medical intake, consultations, clinical evaluations, and treatment decisions.
        </p>

        <h3>Participating pharmacies</h3>

        <p>
          Licensed pharmacies responsible for prescription processing, medication fulfillment, and
          related patient services.
        </p>

        <h3>Payment processors</h3>

        <p>
          Stripe and other authorized financial service providers responsible for payment
          processing, refunds, and fraud prevention.
        </p>

        <h3>Technology and infrastructure providers</h3>

        <p>
          Authorized hosting, database, authentication, security, and communications providers
          supporting our platform.
        </p>

        <h3>Shipping and delivery providers</h3>

        <p>Authorized carriers responsible for delivering orders and providing shipment updates.</p>

        <h3>Legal and regulatory authorities</h3>

        <p>
          Government agencies, courts, law enforcement, or regulatory authorities when disclosure is
          legally required or otherwise permitted by applicable law.
        </p>

        <h3>Business transactions</h3>

        <p>
          Information may be transferred in connection with a merger, acquisition, restructuring, or
          sale of business assets, subject to applicable privacy requirements.
        </p>

        <p>
          We do not authorize service providers to use protected health information for unrelated
          advertising or marketing purposes.
        </p>

        <h2>8. Cookies, Analytics, and Advertising</h2>

        <p>LegacyRX may use cookies and similar technologies to:</p>

        <ul>
          <li>Maintain secure login sessions.</li>
          <li>Remember user preferences.</li>
          <li>Improve website functionality.</li>
          <li>Analyze website performance.</li>
          <li>Prevent fraud and unauthorized access.</li>
          <li>Support permitted advertising activities.</li>
        </ul>

        <p>
          Where required, we obtain consent before using nonessential cookies or advertising
          technologies.
        </p>

        <p>
          LegacyRX does not authorize advertising platforms to receive protected health information,
          medical intake responses, prescription information, or other sensitive health data in
          violation of applicable law.
        </p>

        <p>
          We restrict advertising and tracking technologies on authenticated patient pages, medical
          intake forms, and other sensitive healthcare environments as appropriate.
        </p>

        <p>
          You may manage cookies through your browser settings and available website privacy
          controls.
        </p>

        <h2>9. Email and SMS Communications</h2>

        <p>We may communicate with you by email, telephone, or text message regarding:</p>

        <ul>
          <li>Account activity</li>
          <li>Order confirmations</li>
          <li>Payment receipts</li>
          <li>Medical intake reminders</li>
          <li>Prescription and shipping updates</li>
          <li>Refill reminders</li>
          <li>Customer support</li>
          <li>Security notifications</li>
        </ul>

        <p>Promotional emails and text messages are subject to applicable consent requirements.</p>

        <p>
          You may unsubscribe from promotional emails using the unsubscribe link or opt out of
          promotional text messages by replying STOP.
        </p>

        <p>Message and data rates may apply. Message frequency may vary.</p>

        <p>
          Mobile information and SMS opt-in consent will not be sold or shared with third parties or
          affiliates for their own marketing or promotional purposes. Authorized service providers
          may process such information solely to support communications on our behalf.
        </p>

        <p>
          Opting out of promotional communications does not necessarily prevent essential
          transactional, security, or legally required communications.
        </p>

        <h2>10. Billing, Subscriptions, and Refills</h2>

        <p>
          LegacyRX may process one-time payments and, when available, recurring subscription
          payments.
        </p>

        <p>
          Recurring billing will require appropriate patient authorization and disclosure of
          applicable pricing, billing frequency, and cancellation terms.
        </p>

        <p>
          Prescription refills remain subject to clinical approval, applicable laws, and pharmacy
          requirements.
        </p>

        <p>
          We may retain transaction and subscription information to manage billing, fulfill orders,
          provide refunds, and comply with financial recordkeeping obligations.
        </p>

        <h2>11. Data Security</h2>

        <p>
          LegacyRX uses administrative, technical, and physical safeguards designed to protect
          personal and health information against unauthorized access, disclosure, alteration, or
          destruction.
        </p>

        <p>Safeguards may include:</p>

        <ul>
          <li>Encryption during transmission and storage, as appropriate.</li>
          <li>Secure authentication.</li>
          <li>Multifactor authentication.</li>
          <li>Role-based access controls.</li>
          <li>Restricted access to sensitive information.</li>
          <li>Security monitoring.</li>
          <li>Vendor security assessments.</li>
          <li>Incident response procedures.</li>
        </ul>

        <p>
          No electronic transmission or storage system can be guaranteed to be completely secure.
        </p>

        <p>
          If a security incident occurs, LegacyRX will investigate and provide notifications as
          required by applicable law.
        </p>

        <h2>12. Data Retention</h2>

        <p>We retain personal and health information for as long as reasonably necessary to:</p>

        <ul>
          <li>Provide requested services.</li>
          <li>Maintain patient and transaction records.</li>
          <li>Comply with medical and financial recordkeeping requirements.</li>
          <li>Resolve disputes.</li>
          <li>Prevent fraud.</li>
          <li>Enforce contractual obligations.</li>
          <li>Meet legal and regulatory requirements.</li>
        </ul>

        <p>
          Medical records maintained by independent healthcare providers and pharmacies may be
          subject to separate retention requirements.
        </p>

        <p>
          Information that is no longer required will be deleted, securely disposed of, or
          deidentified as appropriate.
        </p>

        <h2>13. Your Privacy Rights</h2>

        <p>Depending on applicable law and your state of residence, you may have the right to:</p>

        <ul>
          <li>Access your personal information.</li>
          <li>Correct inaccurate information.</li>
          <li>Request deletion of eligible information.</li>
          <li>Obtain a portable copy of certain information.</li>
          <li>Withdraw consent.</li>
          <li>Opt out of targeted advertising or certain data sharing.</li>
          <li>Restrict certain uses of sensitive personal information.</li>
          <li>Appeal decisions concerning privacy requests.</li>
          <li>Exercise your privacy rights without unlawful discrimination.</li>
        </ul>

        <p>
          Certain information may be retained when required by law, including medical records,
          financial records, and information necessary to complete transactions or prevent fraud.
        </p>

        <p>To exercise your rights, email {emailLink} with the subject line “Privacy Request.”</p>

        <p>We may verify your identity before fulfilling your request.</p>

        <p>
          Requests concerning medical records maintained by independent healthcare providers may
          need to be directed to the applicable provider.
        </p>

        <h2>14. California and Other State Privacy Rights</h2>

        <p>
          Residents of California and other states with applicable comprehensive privacy laws may
          have additional rights concerning their personal information.
        </p>

        <p>
          These rights may include access, correction, deletion, data portability, and opting out of
          certain sales, sharing, or targeted advertising activities.
        </p>

        <p>LegacyRX does not sell personal information for monetary compensation.</p>

        <p>
          Certain advertising technologies may constitute sharing or targeted advertising under
          applicable state law. Where applicable, LegacyRX will provide appropriate opt-out
          mechanisms and honor legally recognized opt-out preference signals, including Global
          Privacy Control.
        </p>

        <p>Additional state-specific disclosures will be provided where legally required.</p>

        <h2>15. Children’s Privacy</h2>

        <p>LegacyRX services are intended for individuals who are at least 18 years old.</p>

        <p>
          We do not knowingly collect personal information from children under 13 or knowingly
          provide services to minors through our adult treatment programs.
        </p>

        <p>
          If we become aware that information has been collected from a child in violation of
          applicable law, we will take appropriate steps to address the information.
        </p>

        <h2>16. Third-Party Websites and Services</h2>

        <p>
          Our website may contain links to third-party websites, healthcare platforms, pharmacies,
          or payment services.
        </p>

        <p>
          These third parties may maintain their own privacy policies and data handling practices.
        </p>

        <p>
          We encourage users to review applicable third-party privacy notices before providing
          personal or health information.
        </p>

        <h2>17. United States Services</h2>

        <p>
          LegacyRX is intended to serve eligible patients located within the United States, subject
          to state-specific healthcare, licensing, and prescription requirements.
        </p>

        <p>Availability of medications and healthcare services may vary by state.</p>

        <h2>18. Changes to This Privacy Policy</h2>

        <p>
          We may update this Privacy Policy periodically to reflect changes in our services,
          technology, legal obligations, or business practices.
        </p>

        <p>The updated version will be published on our website with a revised effective date.</p>

        <p>
          Where required by law, we will provide additional notice or obtain consent before
          implementing material changes to our privacy practices.
        </p>

        <h2>19. Contact Us</h2>

        <p>
          For questions, concerns, complaints, or requests regarding your privacy or personal
          information, please contact:
        </p>
      </div>
    </LegalPage>
  );
}
