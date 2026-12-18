export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.15";
  };
  public: {
    Tables: {
      branded_monthly_prices: {
        Row: {
          id: string;
          product: string;
          strength: string;
          amount_cents: number;
          version: number;
        };
        Insert: {
          id: string;
          product: string;
          strength: string;
          amount_cents: number;
          version?: number;
        };
        Update: {
          id?: string;
          product?: string;
          strength?: string;
          amount_cents?: number;
          version?: number;
        };
        Relationships: [];
      };
      checkout_intake_expiries: {
        Row: {
          order_id: string;
          next_check_at: string | null;
          check_started_at: string | null;
          checks: number;
          state: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      checkout_referral_refunds: {
        Row: {
          order_id: string;
          master_id: string;
          operation_id: string;
          covered_by_prior_refunds: boolean;
          amount_cents: number | null;
          claimed_at: string | null;
          lease_until: string | null;
          stripe_refund_id: string | null;
          review_reason: string | null;
          next_check_at: string | null;
          checks: number;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      beluga_order_cancellations: {
        Row: {
          order_id: string;
          master_id: string | null;
          intake_expired: boolean;
          outcome: string;
          requested_at: string;
          api_outcome: string | null;
          api_already_processed: boolean | null;
          refund_lease_until: string | null;
          review_reason: string | null;
          checks: number;
          next_check_at: string | null;
        };
        Insert: { order_id: string; master_id: string; outcome?: string; requested_at?: string };
        Update: { order_id?: string; master_id?: string; outcome?: string; requested_at?: string };
        Relationships: [];
      };
      checkout_intake_reminders: {
        Row: {
          order_id: string;
          reminder_day: number;
          due_at: string;
          expires_at: string;
          queued_at: string;
          sent_at: string | null;
        };
        Insert: {
          order_id: string;
          reminder_day: number;
          due_at: string;
          expires_at: string;
          queued_at?: string;
          sent_at?: string | null;
        };
        Update: {
          order_id?: string;
          reminder_day?: number;
          due_at?: string;
          expires_at?: string;
          queued_at?: string;
          sent_at?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "checkout_intake_reminders_order_id_fkey";
            columns: ["order_id"];
            isOneToOne: false;
            referencedRelation: "stripe_order_checkout";
            referencedColumns: ["order_id"];
          },
        ];
      };
      stripe_order_checkout_events: {
        Row: {
          stripe_account_id: string;
          event_id: string;
          order_id: string;
          event_type: string;
          received_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [
          {
            foreignKeyName: "stripe_order_checkout_events_order_id_fkey";
            columns: ["order_id"];
            isOneToOne: false;
            referencedRelation: "stripe_order_checkout";
            referencedColumns: ["order_id"];
          },
        ];
      };
      stripe_order_checkout: {
        Row: {
          order_id: string;
          result_url: string;
          checkout_key: string;
          stripe_account_id: string;
          amount_cents: number;
          payment_mode: "test" | "live";
          payment_status: "pending" | "expired" | "authorized" | "released" | "paid" | "refunded";
          authorized_at: string | null;
          authorization_event_id: string | null;
          authorization_check_at: string | null;
          release_requested_at: string | null;
          release_lease_until: string | null;
          refund_requested_at: string | null;
          refund_id: string | null;
          refund_status: "pending" | "succeeded" | "failed" | null;
          checkout_offer: Json | null;
          refund_policy_version: string | null;
          refund_policy_accepted_at: string | null;
          consultation_fee_cents: number | null;
        };
        Insert: {
          order_id: string;
          result_url: string;
          checkout_key: string;
          stripe_account_id: string;
          amount_cents: number;
          payment_mode: "test" | "live";
        };
        Update: {
          payment_status?: "pending" | "expired" | "authorized" | "released" | "paid" | "refunded";
          authorization_check_at?: string | null;
          release_requested_at?: string | null;
          release_lease_until?: string | null;
          refund_requested_at?: string | null;
          refund_id?: string | null;
          refund_status?: "pending" | "succeeded" | "failed" | null;
        };
        Relationships: [
          {
            foreignKeyName: "stripe_order_checkout_order_id_fkey";
            columns: ["order_id"];
            isOneToOne: true;
            referencedRelation: "orders";
            referencedColumns: ["id"];
          },
        ];
      };
      beluga_visits: {
        Row: {
          master_id: string;
          environment: "test" | "live";
          order_id: string | null;
          test_reference: string | null;
          creation_status: "pending" | "created" | "uncertain" | "failed";
          creation_attempted_at: string | null;
          creation_error_code: string | null;
          creation_retry_attempted: boolean;
          intake_confirmed_at: string | null;
          booking_requirement: "check" | "required" | null;
          created_at: string;
          beluga_created_at: string | null;
          form_link: string | null;
        };
        Insert: {
          master_id: string;
          environment: "test" | "live";
          order_id?: string | null;
          test_reference?: string | null;
          creation_status?: "pending" | "created" | "uncertain" | "failed";
          creation_attempted_at?: string | null;
          creation_error_code?: string | null;
          creation_retry_attempted?: boolean;
          intake_confirmed_at?: string | null;
          booking_requirement?: "check" | "required" | null;
          created_at?: string;
          beluga_created_at?: string | null;
          form_link?: string | null;
        };
        Update: {
          creation_status?: "pending" | "created" | "uncertain" | "failed";
          creation_attempted_at?: string | null;
          creation_error_code?: string | null;
          creation_retry_attempted?: boolean;
          intake_confirmed_at?: string | null;
          booking_requirement?: "check" | "required" | null;
          beluga_created_at?: string | null;
          form_link?: string | null;
        };
        Relationships: [];
      };
      beluga_webhook_events: {
        Row: {
          id: string;
          master_id: string;
          environment: "test" | "live";
          event: string;
          received_at: string;
          payload: Json;
          fingerprint: string;
          possible_duplicate: boolean;
        };
        Insert: {
          id?: string;
          master_id: string;
          environment: "test" | "live";
          event: string;
          received_at?: string;
          payload: Json;
          fingerprint: string;
          possible_duplicate: boolean;
        };
        Update: { payload?: Json };
        Relationships: [];
      };
      admin_roles: {
        Row: {
          user_id: string;
          role: "owner" | "staff";
          view_orders: boolean;
          manage_order_notes: boolean;
          export_orders: boolean;
          manage_order_refunds: boolean;
          view_leads: boolean;
          delete_leads: boolean;
          view_pricing: boolean;
          manage_coupons: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          role: "owner" | "staff";
          view_orders?: boolean;
          manage_order_notes?: boolean;
          export_orders?: boolean;
          manage_order_refunds?: boolean;
          view_leads?: boolean;
          delete_leads?: boolean;
          view_pricing?: boolean;
          manage_coupons?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          user_id?: string;
          role?: "owner" | "staff";
          view_orders?: boolean;
          manage_order_notes?: boolean;
          export_orders?: boolean;
          manage_order_refunds?: boolean;
          view_leads?: boolean;
          delete_leads?: boolean;
          view_pricing?: boolean;
          manage_coupons?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      admin_order_notes: {
        Row: {
          id: string;
          order_id: string;
          author_id: string;
          author_email: string;
          author_name: string | null;
          body: string;
          created_at: string;
        };
        Insert: {
          id: string;
          order_id: string;
          author_id: string;
          author_email: string;
          author_name?: string | null;
          body: string;
          created_at?: string;
        };
        Update: { body?: string };
        Relationships: [];
      };
      admin_audit_log: {
        Row: {
          id: number;
          actor_id: string | null;
          action: string;
          object_type: string;
          object_id: string | null;
          occurred_at: string;
          result: "denied" | "success" | "failure" | "validation_error";
        };
        Insert: {
          id?: number;
          actor_id?: string | null;
          action: string;
          object_type: string;
          object_id?: string | null;
          occurred_at?: string;
          result: "denied" | "success" | "failure" | "validation_error";
        };
        Update: {
          id?: number;
          actor_id?: string | null;
          action?: string;
          object_type?: string;
          object_id?: string | null;
          occurred_at?: string;
          result?: "denied" | "success" | "failure" | "validation_error";
        };
        Relationships: [];
      };
      account_email_claims: {
        Row: {
          email: string;
          user_id: string;
          claimed_at: string;
        };
        Insert: {
          email: string;
          user_id: string;
          claimed_at?: string;
        };
        Update: {
          email?: string;
          user_id?: string;
          claimed_at?: string;
        };
        Relationships: [];
      };
      contact_messages: {
        Row: {
          created_at: string;
          delivery_accepted_at: string | null;
          delivery_attempted_at: string | null;
          delivery_status: string;
          email: string;
          id: string;
          marketing_consent: boolean;
          message: string;
          name: string;
          phone: string;
          transactional_consent: boolean;
        };
        Insert: {
          created_at?: string;
          delivery_accepted_at?: string | null;
          delivery_attempted_at?: string | null;
          delivery_status?: string;
          email: string;
          id?: string;
          marketing_consent?: boolean;
          message: string;
          name: string;
          phone: string;
          transactional_consent?: boolean;
        };
        Update: {
          created_at?: string;
          delivery_accepted_at?: string | null;
          delivery_attempted_at?: string | null;
          delivery_status?: string;
          email?: string;
          id?: string;
          marketing_consent?: boolean;
          message?: string;
          name?: string;
          phone?: string;
          transactional_consent?: boolean;
        };
        Relationships: [];
      };
      coupons: {
        Row: {
          active: boolean;
          amount: number;
          code: string;
          created_at: string;
          expires_at: string | null;
          id: string;
          max_uses: number | null;
          meds: string[];
          type: string;
          updated_at: string;
          uses: number;
        };
        Insert: {
          active?: boolean;
          amount: number;
          code: string;
          created_at?: string;
          expires_at?: string | null;
          id?: string;
          max_uses?: number | null;
          meds?: string[];
          type: string;
          updated_at?: string;
          uses?: number;
        };
        Update: {
          active?: boolean;
          amount?: number;
          code?: string;
          created_at?: string;
          expires_at?: string | null;
          id?: string;
          max_uses?: number | null;
          meds?: string[];
          type?: string;
          updated_at?: string;
          uses?: number;
        };
        Relationships: [];
      };
      funnel_leads: {
        Row: {
          age_18: string | null;
          created_at: string;
          email: string | null;
          email_consent: boolean;
          email_marketing_consent: boolean;
          first_name: string | null;
          id: string;
          last_name: string | null;
          on_glp1: string | null;
          phone: string | null;
          session_id: string;
          sms_marketing_consent: boolean;
          sms_transactional_consent: boolean;
          stage: string;
          state: string | null;
          updated_at: string;
        };
        Insert: {
          age_18?: string | null;
          created_at?: string;
          email?: string | null;
          email_consent?: boolean;
          email_marketing_consent?: boolean;
          first_name?: string | null;
          id?: string;
          last_name?: string | null;
          on_glp1?: string | null;
          phone?: string | null;
          session_id: string;
          sms_marketing_consent?: boolean;
          sms_transactional_consent?: boolean;
          stage?: string;
          state?: string | null;
          updated_at?: string;
        };
        Update: {
          age_18?: string | null;
          created_at?: string;
          email?: string | null;
          email_consent?: boolean;
          email_marketing_consent?: boolean;
          first_name?: string | null;
          id?: string;
          last_name?: string | null;
          on_glp1?: string | null;
          phone?: string | null;
          session_id?: string;
          sms_marketing_consent?: boolean;
          sms_transactional_consent?: boolean;
          stage?: string;
          state?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      fuse_webhook_events: {
        Row: {
          event: string;
          idempotency_key: string;
          received_at: string;
        };
        Insert: {
          event: string;
          idempotency_key: string;
          received_at?: string;
        };
        Update: {
          event?: string;
          idempotency_key?: string;
          received_at?: string;
        };
        Relationships: [];
      };
      payment_test_orders: {
        Row: {
          access_token_hash: string;
          amount_cents: number;
          created_at: string;
          currency: string;
          email: string;
          id: string;
          last_event: string | null;
          last_event_id: string | null;
          medication: string;
          order_number: string;
          plan_id: string;
          status: string;
          stripe_payment_intent_id: string | null;
          stripe_session_id: string | null;
          updated_at: string;
        };
        Insert: {
          access_token_hash: string;
          amount_cents: number;
          created_at?: string;
          currency?: string;
          email: string;
          id?: string;
          last_event?: string | null;
          last_event_id?: string | null;
          medication: string;
          order_number: string;
          plan_id: string;
          status?: string;
          stripe_payment_intent_id?: string | null;
          stripe_session_id?: string | null;
          updated_at?: string;
        };
        Update: {
          access_token_hash?: string;
          amount_cents?: number;
          created_at?: string;
          currency?: string;
          email?: string;
          id?: string;
          last_event?: string | null;
          last_event_id?: string | null;
          medication?: string;
          order_number?: string;
          plan_id?: string;
          status?: string;
          stripe_payment_intent_id?: string | null;
          stripe_session_id?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      payment_test_webhook_events: {
        Row: { event_id: string; event_type: string; received_at: string };
        Insert: { event_id: string; event_type: string; received_at?: string };
        Update: { event_id?: string; event_type?: string; received_at?: string };
        Relationships: [];
      };
      order_failures: {
        Row: {
          amount: number | null;
          coupon_code: string | null;
          created_at: string;
          email: string | null;
          first_name: string | null;
          id: string;
          last_name: string | null;
          medication: string | null;
          phone: string | null;
          plan_id: string | null;
          product_id: string | null;
          reason: string | null;
          session_id: string | null;
          state: string | null;
        };
        Insert: {
          amount?: number | null;
          coupon_code?: string | null;
          created_at?: string;
          email?: string | null;
          first_name?: string | null;
          id?: string;
          last_name?: string | null;
          medication?: string | null;
          phone?: string | null;
          plan_id?: string | null;
          product_id?: string | null;
          reason?: string | null;
          session_id?: string | null;
          state?: string | null;
        };
        Update: {
          amount?: number | null;
          coupon_code?: string | null;
          created_at?: string;
          email?: string | null;
          first_name?: string | null;
          id?: string;
          last_name?: string | null;
          medication?: string | null;
          phone?: string | null;
          plan_id?: string | null;
          product_id?: string | null;
          reason?: string | null;
          session_id?: string | null;
          state?: string | null;
        };
        Relationships: [];
      };
      orders: {
        Row: {
          apt: string | null;
          card_last4: string | null;
          city: string | null;
          coupon_code: string | null;
          created_at: string;
          discount: number;
          dob: string | null;
          email: string;
          environment: string;
          first_name: string | null;
          fuse_order_id: string | null;
          fuse_session_id: string | null;
          fuzerx_consult_id: string | null;
          fuzerx_fill_request_id: string | null;
          fuzerx_last_event: string | null;
          fuzerx_patient_token: string | null;
          fuzerx_prescription_token: string | null;
          fuzerx_status: string | null;
          fuzerx_updated_at: string | null;
          gender: string | null;
          id: string;
          is_renewal: boolean;
          last_name: string | null;
          medication: string;
          order_number: string;
          payment_mode: string;
          phone: string | null;
          plan_id: string;
          product_id: string;
          product_name: string;
          provider_last_event: string | null;
          session_id: string | null;
          state: string | null;
          status: string;
          street: string | null;
          stripe_invoice_id: string | null;
          stripe_payment_intent_id: string | null;
          stripe_session_id: string | null;
          stripe_subscription_id: string | null;
          subtotal: number;
          total: number;
          user_id: string | null;
          zip: string | null;
        };
        Insert: {
          apt?: string | null;
          card_last4?: string | null;
          city?: string | null;
          coupon_code?: string | null;
          created_at?: string;
          discount?: number;
          dob?: string | null;
          email: string;
          environment?: string;
          first_name?: string | null;
          fuse_order_id?: string | null;
          fuse_session_id?: string | null;
          fuzerx_consult_id?: string | null;
          fuzerx_fill_request_id?: string | null;
          fuzerx_last_event?: string | null;
          fuzerx_patient_token?: string | null;
          fuzerx_prescription_token?: string | null;
          fuzerx_status?: string | null;
          fuzerx_updated_at?: string | null;
          gender?: string | null;
          id?: string;
          is_renewal?: boolean;
          last_name?: string | null;
          medication: string;
          order_number: string;
          payment_mode?: string;
          phone?: string | null;
          plan_id: string;
          product_id: string;
          product_name: string;
          provider_last_event?: string | null;
          session_id?: string | null;
          state?: string | null;
          status?: string;
          street?: string | null;
          stripe_invoice_id?: string | null;
          stripe_payment_intent_id?: string | null;
          stripe_session_id?: string | null;
          stripe_subscription_id?: string | null;
          subtotal: number;
          total: number;
          user_id?: string | null;
          zip?: string | null;
        };
        Update: {
          apt?: string | null;
          card_last4?: string | null;
          city?: string | null;
          coupon_code?: string | null;
          created_at?: string;
          discount?: number;
          dob?: string | null;
          email?: string;
          environment?: string;
          first_name?: string | null;
          fuse_order_id?: string | null;
          fuse_session_id?: string | null;
          fuzerx_consult_id?: string | null;
          fuzerx_fill_request_id?: string | null;
          fuzerx_last_event?: string | null;
          fuzerx_patient_token?: string | null;
          fuzerx_prescription_token?: string | null;
          fuzerx_status?: string | null;
          fuzerx_updated_at?: string | null;
          gender?: string | null;
          id?: string;
          is_renewal?: boolean;
          last_name?: string | null;
          medication?: string;
          order_number?: string;
          payment_mode?: string;
          phone?: string | null;
          plan_id?: string;
          product_id?: string;
          product_name?: string;
          provider_last_event?: string | null;
          session_id?: string | null;
          state?: string | null;
          status?: string;
          street?: string | null;
          stripe_invoice_id?: string | null;
          stripe_payment_intent_id?: string | null;
          stripe_session_id?: string | null;
          stripe_subscription_id?: string | null;
          subtotal?: number;
          total?: number;
          user_id?: string | null;
          zip?: string | null;
        };
        Relationships: [];
      };
      subscriptions: {
        Row: {
          cancel_at_period_end: boolean;
          created_at: string;
          current_period_end: string | null;
          current_period_start: string | null;
          email: string;
          environment: string;
          first_order_number: string | null;
          id: string;
          medication: string | null;
          price_id: string;
          status: string;
          stripe_customer_id: string;
          stripe_subscription_id: string;
          updated_at: string;
          user_id: string | null;
        };
        Insert: {
          cancel_at_period_end?: boolean;
          created_at?: string;
          current_period_end?: string | null;
          current_period_start?: string | null;
          email: string;
          environment?: string;
          first_order_number?: string | null;
          id?: string;
          medication?: string | null;
          price_id: string;
          status?: string;
          stripe_customer_id: string;
          stripe_subscription_id: string;
          updated_at?: string;
          user_id?: string | null;
        };
        Update: {
          cancel_at_period_end?: boolean;
          created_at?: string;
          current_period_end?: string | null;
          current_period_start?: string | null;
          email?: string;
          environment?: string;
          first_order_number?: string | null;
          id?: string;
          medication?: string | null;
          price_id?: string;
          status?: string;
          stripe_customer_id?: string;
          stripe_subscription_id?: string;
          updated_at?: string;
          user_id?: string | null;
        };
        Relationships: [];
      };
    };
    Views: {
      eligible_checkout_intake_reminders: {
        Row: { order_id: string; reminder_day: number; due_at: string; expires_at: string };
        Relationships: [];
      };
      pending_checkout_intake_reminders: {
        Row: { order_id: string; reminder_day: number; due_at: string; expires_at: string };
        Relationships: [];
      };
      order_overviews: {
        Row: {
          id: string;
          user_id: string | null;
          email: string;
          order_number: string;
          product_name: string;
          created_at: string;
          total: number;
          status: string;
          environment: string;
          search_text: string;
          payment_status:
            | "pending"
            | "expired"
            | "authorized"
            | "released"
            | "paid"
            | "refunded"
            | null;
          refund_status: "pending" | "succeeded" | "failed" | null;
          refund_failed: boolean;
          intake_submitted: boolean;
          consultation_completed: boolean;
          prescription_written: boolean;
          cancellation_requested: boolean;
          full_refund_requested: boolean;
          visit_outcome: "prescribed" | "referred" | "review" | null;
          refunded_amount_cents: number | null;
        };
        Relationships: [];
      };
      order_fulfillment_overviews: {
        Row: Database["public"]["Views"]["order_overviews"]["Row"] & {
          fulfillment_status: string | null;
          pharmacy_orders: Json;
          tracking_statuses: string[];
        };
        Relationships: [];
      };
    };
    Functions: {
      export_stripe_order_references: {
        Args: { p_from: string; p_through: string };
        Returns: Json;
      };
      update_branded_monthly_price: {
        Args: {
          p_actor_id: string;
          p_id: string;
          p_expected_version: number;
          p_amount_cents: number;
        };
        Returns: Database["public"]["Tables"]["branded_monthly_prices"]["Row"];
      };
      reserve_branded_stripe_checkout: {
        Args: {
          p_user_id: string | null;
          p_email: string;
          p_mode: string;
          p_account_id: string;
          p_checkout_key: string;
          p_med: string;
          p_price_id: string;
          p_expected_amount_cents: number;
          p_result_url: string;
          p_offer: Json;
        };
        Returns: string;
      };
      reserve_legacy_stripe_checkout: {
        Args: Database["public"]["Functions"]["reserve_stripe_order_checkout"]["Args"] & {
          p_offer: Json;
        };
        Returns: string;
      };
      claim_checkout_email: {
        Args: { p_mode: "test" | "live"; p_order_id?: string };
        Returns: {
          id: string;
          kind: "payment" | "cancellation" | "refund" | "reminder";
          attempts: number;
          recipient: string | null;
          status: "sending" | "skipped";
        }[];
      };
      finish_checkout_email: {
        Args: {
          p_id: string;
          p_attempt: number;
          p_result: "accepted" | "not_sent" | "unconfirmed";
          p_provider_message_id?: string;
        };
        Returns: undefined;
      };
      record_checkout_authorization: {
        Args: {
          p_mode: string;
          p_account_id: string;
          p_order_id: string;
          p_session_id: string;
          p_intent: string;
          p_amount: number;
          p_event_id: string;
        };
        Returns: string;
      };
      reconcile_checkout_authorization: {
        Args: {
          p_mode: string;
          p_account_id: string;
          p_order_id: string;
          p_session_id: string;
          p_intent: string;
          p_amount: number;
          p_result: string;
          p_actor_id: string | null;
          p_unopened: boolean;
        };
        Returns: string;
      };
      refund_actions_enabled: { Args: { p_mode: string; p_account_id: string }; Returns: boolean };
      due_checkout_refunds: {
        Args: { p_mode: string; p_account_id: string };
        Returns: {
          order_id: string;
          kind: "referral" | "cancellation" | "expiry" | "authorization";
        }[];
      };
      claim_intake_expiry: {
        Args: {
          p_mode: string;
          p_order_id: string;
          p_master_id: string;
          p_account_id: string;
          p_intent: string;
          p_amount: number;
          p_visit: string;
          p_payment: string;
        };
        Returns: string;
      };
      claim_referral_refund: {
        Args: {
          p_mode: string;
          p_order_id: string;
          p_master_id: string;
          p_account_id: string;
          p_intent: string;
          p_amount: number;
          p_version: string;
          p_fee: number;
          p_prior_refunds: Json;
          p_visit: string;
          p_payment: string;
        };
        Returns: Json;
      };
      save_referral_refund: {
        Args: {
          p_mode: string;
          p_order_id: string;
          p_account_id: string;
          p_payment_intent_id: string;
          p_amount_cents: number;
          p_currency: string;
          p_refund_id: string;
          p_refund_status: string;
          p_operation_id: string;
        };
        Returns: undefined;
      };
      due_order_cancellations: {
        Args: { p_mode: string; p_account_id: string };
        Returns: { order_id: string }[];
      };
      reconcile_order_cancellation: {
        Args: {
          p_mode: string;
          p_order_id: string;
          p_master_id: string;
          p_account_id: string;
          p_intent: string;
          p_amount: number;
          p_visit: string;
          p_payment: string;
        };
        Returns: string;
      };
      claim_beluga_cancellation: {
        Args: {
          p_mode: string;
          p_actor_id: string;
          p_order_id: string;
          p_account_id: string;
          p_can_start: boolean;
        };
        Returns: Json;
      };
      save_beluga_cancellation: {
        Args: {
          p_mode: string;
          p_account_id: string;
          p_actor_id: string | null;
          p_order_id: string;
          p_master_id: string;
          p_outcome: string;
          p_already_processed: boolean | null;
        };
        Returns: undefined;
      };
      queue_checkout_intake_reminders: { Args: Record<PropertyKey, never>; Returns: number };
      accept_checkout_refund_policy: {
        Args: {
          p_order_id: string;
          p_mode: string;
          p_account_id: string;
          p_amount_cents: number;
          p_version: string;
          p_consultation_fee_cents: number;
        };
        Returns: boolean;
      };
      reserve_stripe_order_checkout: {
        Args: {
          p_user_id: string | null;
          p_email: string;
          p_mode: "test" | "live";
          p_account_id: string;
          p_checkout_key: string;
          p_med: string;
          p_plan: string;
          p_product_name: string;
          p_amount_cents: number;
          p_result_url: string;
        };
        Returns: string;
      };
      apply_stripe_order_checkout_event: {
        Args: {
          p_event_id: string;
          p_event_type: string;
          p_mode: "test" | "live";
          p_account_id: string;
          p_order_id: string;
          p_session_id: string;
          p_payment_intent_id: string | null;
          p_amount_cents: number;
          p_currency: string;
        };
        Returns: string;
      };
      bind_stripe_order_session: {
        Args: { p_order_id: string; p_account_id: string; p_session_id: string };
        Returns: undefined;
      };
      claim_stripe_order_refund: {
        Args: { p_order_id: string; p_account_id: string; p_mode: "test" | "live" };
        Returns: undefined;
      };
      save_stripe_order_refund: {
        Args: {
          p_order_id: string;
          p_account_id: string;
          p_mode: "test" | "live";
          p_payment_intent_id: string;
          p_amount_cents: number;
          p_currency: string;
          p_refund_id: string;
          p_refund_status: string;
        };
        Returns: undefined;
      };
      admin_order_summary: { Args: { p_from: string; p_through: string }; Returns: Json };
      admin_refund_payment: {
        Args: { p_mode: string; p_order_id: string; p_account_id: string };
        Returns: Json;
      };
      claim_admin_refund: {
        Args: {
          p_mode: string;
          p_actor_id: string;
          p_order_id: string;
          p_account_id: string;
          p_request_id: string;
          p_amount_cents: number;
          p_expected_available_cents: number;
        };
        Returns: Json;
      };
      close_admin_refund: {
        Args: {
          p_mode: string;
          p_actor_id: string;
          p_order_id: string;
          p_account_id: string;
          p_request_id: string;
        };
        Returns: undefined;
      };
      save_admin_refund: {
        Args: {
          p_mode: string;
          p_request_id: string;
          p_order_id: string;
          p_account_id: string;
          p_payment_intent_id: string;
          p_amount_cents: number;
          p_currency: string;
          p_refund_id: string;
          p_refund_status: string;
        };
        Returns: undefined;
      };
      receive_beluga_webhook: {
        Args: { p_environment: string; p_payload: Json; p_fingerprint: string };
        Returns: string;
      };
      list_admin_staff: {
        Args: { p_actor_id: string };
        Returns: {
          user_id: string;
          email: string | null;
          updated_at: string;
          view_orders: boolean;
          manage_order_notes: boolean;
          export_orders: boolean;
          manage_order_refunds: boolean;
          view_leads: boolean;
          delete_leads: boolean;
          view_pricing: boolean;
        }[];
      };
      add_admin_order_note: {
        Args: { p_actor_id: string; p_order_id: string; p_note_id: string; p_body: string };
        Returns: undefined;
      };
      export_admin_orders: {
        Args: { p_from: string; p_through: string; p_status: string };
        Returns: Json;
      };
      change_admin_staff_access: {
        Args: {
          p_actor_id: string;
          p_action: "grant" | "update" | "revoke";
          p_staff_id: string | null;
          p_email: string | null;
          p_version: string | null;
          p_view_orders: boolean | null;
          p_manage_order_notes: boolean | null;
          p_export_orders: boolean | null;
          p_manage_order_refunds: boolean | null;
          p_view_leads: boolean | null;
          p_delete_leads: boolean | null;
          p_view_pricing: boolean | null;
        };
        Returns: string;
      };
      delete_admin_coupon: {
        Args: { p_actor_id: string; p_coupon_id: string };
        Returns: undefined;
      };
      delete_admin_funnel_leads: {
        Args: { p_actor_id: string; p_lead_ids: string[] };
        Returns: number;
      };
      save_admin_coupon: {
        Args: {
          p_actor_id: string;
          p_coupon_id: string | null;
          p_code: string;
          p_type: string;
          p_amount: number;
          p_active: boolean;
          p_expires_at: string | null;
          p_max_uses: number | null;
          p_meds: string[];
        };
        Returns: string;
      };
      apply_payment_test_event: {
        Args: {
          p_event_id: string;
          p_event_type: string;
          p_order_id: string;
          p_session_id: string | null;
          p_payment_intent_id: string | null;
          p_target_status: string;
          p_amount_cents: number | null;
          p_currency: string | null;
        };
        Returns: string;
      };
      claim_verified_guest_records: { Args: { _user_id: string }; Returns: string };
      redeem_coupon: { Args: { _code: string }; Returns: undefined };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {},
  },
} as const;
