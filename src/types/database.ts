export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  audit: {
    Tables: {
      logs: {
        Row: {
          account_id: string | null
          action: Database["audit"]["Enums"]["action_type"]
          actor_id: string | null
          actor_type: string | null
          created_at: string | null
          id: number
          impersonator_id: string | null
          ip_address: unknown
          new_data: Json | null
          old_data: Json | null
          resource_id: string | null
          resource_type: string
          user_agent: string | null
        }
        Insert: {
          account_id?: string | null
          action: Database["audit"]["Enums"]["action_type"]
          actor_id?: string | null
          actor_type?: string | null
          created_at?: string | null
          id?: never
          impersonator_id?: string | null
          ip_address?: unknown
          new_data?: Json | null
          old_data?: Json | null
          resource_id?: string | null
          resource_type: string
          user_agent?: string | null
        }
        Update: {
          account_id?: string | null
          action?: Database["audit"]["Enums"]["action_type"]
          actor_id?: string | null
          actor_type?: string | null
          created_at?: string | null
          id?: never
          impersonator_id?: string | null
          ip_address?: unknown
          new_data?: Json | null
          old_data?: Json | null
          resource_id?: string | null
          resource_type?: string
          user_agent?: string | null
        }
        Relationships: []
      }
    }
    Views: {
      v_recent_activity: {
        Row: {
          account_id: string | null
          action: Database["audit"]["Enums"]["action_type"] | null
          actor_id: string | null
          actor_name: string | null
          actor_type: string | null
          avatar_url: string | null
          created_at: string | null
          id: number | null
          ip_address: unknown
          new_data: Json | null
          old_data: Json | null
          resource_id: string | null
          resource_type: string | null
          user_agent: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      [_ in never]: never
    }
    Enums: {
      action_type:
        | "create"
        | "update"
        | "delete"
        | "login"
        | "logout"
        | "invite"
        | "role_change"
        | "subscription_change"
        | "payment"
        | "export"
        | "impersonate_start"
        | "impersonate_end"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  billing: {
    Tables: {
      checkout_intents: {
        Row: {
          account_id: string
          checkout_url: string | null
          created_at: string
          external_subscription_id: string | null
          failure_code: string | null
          id: string
          lease_expires_at: string | null
          plan_id: string
          provider: string
          resolution_code: string | null
          resolved_at: string | null
          resolved_by: string | null
          status: string
          updated_at: string
        }
        Insert: {
          account_id: string
          checkout_url?: string | null
          created_at?: string
          external_subscription_id?: string | null
          failure_code?: string | null
          id?: string
          lease_expires_at?: string | null
          plan_id: string
          provider: string
          resolution_code?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          status: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          checkout_url?: string | null
          created_at?: string
          external_subscription_id?: string | null
          failure_code?: string | null
          id?: string
          lease_expires_at?: string | null
          plan_id?: string
          provider?: string
          resolution_code?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "checkout_intents_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["id"]
          },
        ]
      }
      customers: {
        Row: {
          account_id: string
          created_at: string | null
          external_id: string | null
          id: string
          provider: string
          updated_at: string | null
        }
        Insert: {
          account_id: string
          created_at?: string | null
          external_id?: string | null
          id?: string
          provider?: string
          updated_at?: string | null
        }
        Update: {
          account_id?: string
          created_at?: string | null
          external_id?: string | null
          id?: string
          provider?: string
          updated_at?: string | null
        }
        Relationships: []
      }
      events: {
        Row: {
          created_at: string | null
          customer_id: string | null
          event_type: string
          external_event_id: string
          id: number
          payload: Json
          processed_at: string | null
          provider: string
        }
        Insert: {
          created_at?: string | null
          customer_id?: string | null
          event_type: string
          external_event_id: string
          id?: never
          payload?: Json
          processed_at?: string | null
          provider?: string
        }
        Update: {
          created_at?: string | null
          customer_id?: string | null
          event_type?: string
          external_event_id?: string
          id?: never
          payload?: Json
          processed_at?: string | null
          provider?: string
        }
        Relationships: [
          {
            foreignKeyName: "events_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      financial_anomalies: {
        Row: {
          account_id: string | null
          affected_amount: number | null
          anomaly_type: string
          created_at: string
          currency: string | null
          external_resource_id: string
          first_seen_at: string
          id: string
          invoice_id: string | null
          last_seen_at: string
          observed_status: string | null
          occurrence_count: number
          original_amount: number | null
          payment_id: string | null
          provider: string
          resolution_code: string | null
          resolved_at: string | null
          status: string
          subscription_id: string | null
          updated_at: string
        }
        Insert: {
          account_id?: string | null
          affected_amount?: number | null
          anomaly_type: string
          created_at?: string
          currency?: string | null
          external_resource_id: string
          first_seen_at?: string
          id?: string
          invoice_id?: string | null
          last_seen_at?: string
          observed_status?: string | null
          occurrence_count?: number
          original_amount?: number | null
          payment_id?: string | null
          provider: string
          resolution_code?: string | null
          resolved_at?: string | null
          status?: string
          subscription_id?: string | null
          updated_at?: string
        }
        Update: {
          account_id?: string | null
          affected_amount?: number | null
          anomaly_type?: string
          created_at?: string
          currency?: string | null
          external_resource_id?: string
          first_seen_at?: string
          id?: string
          invoice_id?: string | null
          last_seen_at?: string
          observed_status?: string | null
          occurrence_count?: number
          original_amount?: number | null
          payment_id?: string | null
          provider?: string
          resolution_code?: string | null
          resolved_at?: string | null
          status?: string
          subscription_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "financial_anomalies_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "financial_anomalies_payment_id_fkey"
            columns: ["payment_id"]
            isOneToOne: false
            referencedRelation: "payment_attempts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "financial_anomalies_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: false
            referencedRelation: "subscriptions"
            referencedColumns: ["id"]
          },
        ]
      }
      invoice_line_items: {
        Row: {
          amount: number
          created_at: string | null
          description: string
          id: string
          invoice_id: string
          quantity: number | null
          unit_price: number
        }
        Insert: {
          amount: number
          created_at?: string | null
          description: string
          id?: string
          invoice_id: string
          quantity?: number | null
          unit_price: number
        }
        Update: {
          amount?: number
          created_at?: string | null
          description?: string
          id?: string
          invoice_id?: string
          quantity?: number | null
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "invoice_line_items_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
        ]
      }
      invoices: {
        Row: {
          amount_paid: number | null
          created_at: string | null
          currency: string
          customer_id: string
          external_invoice_id: string | null
          hosted_url: string | null
          id: string
          number: string | null
          paid_at: string | null
          pdf_url: string | null
          period_end: string | null
          period_start: string | null
          provider: string
          status: Database["billing"]["Enums"]["invoice_status"] | null
          subscription_id: string | null
          subtotal: number | null
          tax: number | null
          total: number | null
          updated_at: string | null
        }
        Insert: {
          amount_paid?: number | null
          created_at?: string | null
          currency?: string
          customer_id: string
          external_invoice_id?: string | null
          hosted_url?: string | null
          id?: string
          number?: string | null
          paid_at?: string | null
          pdf_url?: string | null
          period_end?: string | null
          period_start?: string | null
          provider: string
          status?: Database["billing"]["Enums"]["invoice_status"] | null
          subscription_id?: string | null
          subtotal?: number | null
          tax?: number | null
          total?: number | null
          updated_at?: string | null
        }
        Update: {
          amount_paid?: number | null
          created_at?: string | null
          currency?: string
          customer_id?: string
          external_invoice_id?: string | null
          hosted_url?: string | null
          id?: string
          number?: string | null
          paid_at?: string | null
          pdf_url?: string | null
          period_end?: string | null
          period_start?: string | null
          provider?: string
          status?: Database["billing"]["Enums"]["invoice_status"] | null
          subscription_id?: string | null
          subtotal?: number | null
          tax?: number | null
          total?: number | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "invoices_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invoices_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: false
            referencedRelation: "subscriptions"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_attempts: {
        Row: {
          amount: number | null
          attempted_at: string
          created_at: string
          currency: string | null
          external_invoice_id: string | null
          external_payment_id: string | null
          failure_code: string | null
          failure_message: string | null
          id: string
          invoice_id: string | null
          metadata: Json
          provider: string
          status: string
          subscription_id: string | null
        }
        Insert: {
          amount?: number | null
          attempted_at: string
          created_at?: string
          currency?: string | null
          external_invoice_id?: string | null
          external_payment_id?: string | null
          failure_code?: string | null
          failure_message?: string | null
          id?: string
          invoice_id?: string | null
          metadata?: Json
          provider: string
          status: string
          subscription_id?: string | null
        }
        Update: {
          amount?: number | null
          attempted_at?: string
          created_at?: string
          currency?: string | null
          external_invoice_id?: string | null
          external_payment_id?: string | null
          failure_code?: string | null
          failure_message?: string | null
          id?: string
          invoice_id?: string | null
          metadata?: Json
          provider?: string
          status?: string
          subscription_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payment_attempts_invoice_id_fkey"
            columns: ["invoice_id"]
            isOneToOne: false
            referencedRelation: "invoices"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "payment_attempts_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: false
            referencedRelation: "subscriptions"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_methods: {
        Row: {
          brand: string | null
          created_at: string | null
          customer_id: string
          exp_month: number | null
          exp_year: number | null
          external_id: string | null
          id: string
          is_default: boolean | null
          last_four: string | null
          provider: string
          type: Database["billing"]["Enums"]["payment_method_type"]
          updated_at: string | null
        }
        Insert: {
          brand?: string | null
          created_at?: string | null
          customer_id: string
          exp_month?: number | null
          exp_year?: number | null
          external_id?: string | null
          id?: string
          is_default?: boolean | null
          last_four?: string | null
          provider?: string
          type?: Database["billing"]["Enums"]["payment_method_type"]
          updated_at?: string | null
        }
        Update: {
          brand?: string | null
          created_at?: string | null
          customer_id?: string
          exp_month?: number | null
          exp_year?: number | null
          external_id?: string | null
          id?: string
          is_default?: boolean | null
          last_four?: string | null
          provider?: string
          type?: Database["billing"]["Enums"]["payment_method_type"]
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "payment_methods_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
        ]
      }
      plans: {
        Row: {
          created_at: string | null
          currency: string
          description: string | null
          features: Json | null
          id: string
          interval: Database["billing"]["Enums"]["plan_interval"]
          is_active: boolean | null
          limits: Json | null
          name: string
          price: number
          provider_ids: Json | null
          slug: string
          sort_order: number | null
          trial_days: number | null
          updated_at: string | null
        }
        Insert: {
          created_at?: string | null
          currency?: string
          description?: string | null
          features?: Json | null
          id?: string
          interval?: Database["billing"]["Enums"]["plan_interval"]
          is_active?: boolean | null
          limits?: Json | null
          name: string
          price?: number
          provider_ids?: Json | null
          slug: string
          sort_order?: number | null
          trial_days?: number | null
          updated_at?: string | null
        }
        Update: {
          created_at?: string | null
          currency?: string
          description?: string | null
          features?: Json | null
          id?: string
          interval?: Database["billing"]["Enums"]["plan_interval"]
          is_active?: boolean | null
          limits?: Json | null
          name?: string
          price?: number
          provider_ids?: Json | null
          slug?: string
          sort_order?: number | null
          trial_days?: number | null
          updated_at?: string | null
        }
        Relationships: []
      }
      provider_prices: {
        Row: {
          amount: number
          created_at: string
          currency: string
          external_price_id: string | null
          id: string
          is_active: boolean
          metadata: Json
          plan_id: string
          provider: string
          updated_at: string
        }
        Insert: {
          amount: number
          created_at?: string
          currency: string
          external_price_id?: string | null
          id?: string
          is_active?: boolean
          metadata?: Json
          plan_id: string
          provider: string
          updated_at?: string
        }
        Update: {
          amount?: number
          created_at?: string
          currency?: string
          external_price_id?: string | null
          id?: string
          is_active?: boolean
          metadata?: Json
          plan_id?: string
          provider?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "provider_prices_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["id"]
          },
        ]
      }
      reconciliation_state: {
        Row: {
          created_at: string
          failure_count: number
          invoice_watermark: string | null
          last_completed_at: string | null
          last_error_code: string | null
          lease_expires_at: string | null
          lease_owner: string | null
          next_scan_at: string
          scan_cursor: string | null
          scan_watermark: string | null
          subscription_id: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          failure_count?: number
          invoice_watermark?: string | null
          last_completed_at?: string | null
          last_error_code?: string | null
          lease_expires_at?: string | null
          lease_owner?: string | null
          next_scan_at?: string
          scan_cursor?: string | null
          scan_watermark?: string | null
          subscription_id: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          failure_count?: number
          invoice_watermark?: string | null
          last_completed_at?: string | null
          last_error_code?: string | null
          lease_expires_at?: string | null
          lease_owner?: string | null
          next_scan_at?: string
          scan_cursor?: string | null
          scan_watermark?: string | null
          subscription_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "reconciliation_state_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: true
            referencedRelation: "subscriptions"
            referencedColumns: ["id"]
          },
        ]
      }
      recovery_jobs: {
        Row: {
          attempt_count: number
          created_at: string
          external_event_id: string
          id: string
          last_error_code: string | null
          lease_expires_at: string | null
          lease_token: string | null
          locked_at: string | null
          next_attempt_at: string
          provider: string
          reason: string
          resolution: string | null
          resource_id: string
          resource_type: string
          status: string
          updated_at: string
        }
        Insert: {
          attempt_count?: number
          created_at?: string
          external_event_id: string
          id?: string
          last_error_code?: string | null
          lease_expires_at?: string | null
          lease_token?: string | null
          locked_at?: string | null
          next_attempt_at?: string
          provider: string
          reason: string
          resolution?: string | null
          resource_id: string
          resource_type: string
          status?: string
          updated_at?: string
        }
        Update: {
          attempt_count?: number
          created_at?: string
          external_event_id?: string
          id?: string
          last_error_code?: string | null
          lease_expires_at?: string | null
          lease_token?: string | null
          locked_at?: string | null
          next_attempt_at?: string
          provider?: string
          reason?: string
          resolution?: string | null
          resource_id?: string
          resource_type?: string
          status?: string
          updated_at?: string
        }
        Relationships: []
      }
      subscription_items: {
        Row: {
          created_at: string | null
          currency: string | null
          description: string
          id: string
          quantity: number | null
          subscription_id: string
          type: Database["billing"]["Enums"]["subscription_item_type"]
          unit_price: number
          updated_at: string | null
        }
        Insert: {
          created_at?: string | null
          currency?: string | null
          description: string
          id?: string
          quantity?: number | null
          subscription_id: string
          type?: Database["billing"]["Enums"]["subscription_item_type"]
          unit_price?: number
          updated_at?: string | null
        }
        Update: {
          created_at?: string | null
          currency?: string | null
          description?: string
          id?: string
          quantity?: number | null
          subscription_id?: string
          type?: Database["billing"]["Enums"]["subscription_item_type"]
          unit_price?: number
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "subscription_items_subscription_id_fkey"
            columns: ["subscription_id"]
            isOneToOne: false
            referencedRelation: "subscriptions"
            referencedColumns: ["id"]
          },
        ]
      }
      subscriptions: {
        Row: {
          cancel_at_period_end: boolean | null
          canceled_at: string | null
          created_at: string | null
          current_period_end: string | null
          current_period_start: string | null
          customer_id: string
          external_subscription_id: string | null
          id: string
          metadata: Json | null
          plan_id: string
          provider: string
          status: Database["billing"]["Enums"]["subscription_status"]
          trial_end: string | null
          trial_start: string | null
          updated_at: string | null
        }
        Insert: {
          cancel_at_period_end?: boolean | null
          canceled_at?: string | null
          created_at?: string | null
          current_period_end?: string | null
          current_period_start?: string | null
          customer_id: string
          external_subscription_id?: string | null
          id?: string
          metadata?: Json | null
          plan_id: string
          provider?: string
          status?: Database["billing"]["Enums"]["subscription_status"]
          trial_end?: string | null
          trial_start?: string | null
          updated_at?: string | null
        }
        Update: {
          cancel_at_period_end?: boolean | null
          canceled_at?: string | null
          created_at?: string | null
          current_period_end?: string | null
          current_period_start?: string | null
          customer_id?: string
          external_subscription_id?: string | null
          id?: string
          metadata?: Json | null
          plan_id?: string
          provider?: string
          status?: Database["billing"]["Enums"]["subscription_status"]
          trial_end?: string | null
          trial_start?: string | null
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "subscriptions_customer_id_fkey"
            columns: ["customer_id"]
            isOneToOne: false
            referencedRelation: "customers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "subscriptions_plan_id_fkey"
            columns: ["plan_id"]
            isOneToOne: false
            referencedRelation: "plans"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      v_mrr_by_plan: {
        Row: {
          active_count: number | null
          currency: string | null
          interval: Database["billing"]["Enums"]["plan_interval"] | null
          mrr_cents: number | null
          plan_name: string | null
          slug: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      assert_event_invoice_identity: {
        Args: {
          p_external_invoice_id: string
          p_provider: string
          p_subscription_id: string
        }
        Returns: undefined
      }
      reserve_provider_event: {
        Args: {
          p_customer_id: string
          p_event_type: string
          p_external_event_id: string
          p_payload: Json
          p_provider: string
        }
        Returns: boolean
      }
    }
    Enums: {
      invoice_status: "draft" | "open" | "paid" | "void" | "uncollectible"
      payment_method_type: "card" | "bank_transfer" | "wallet" | "other"
      plan_interval: "month" | "year" | "one_time"
      subscription_item_type: "flat" | "per_seat" | "metered" | "tiered"
      subscription_status:
        | "trialing"
        | "active"
        | "past_due"
        | "canceled"
        | "paused"
        | "unpaid"
        | "incomplete"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      accounts: {
        Row: {
          billing_email: string | null
          country: string | null
          created_at: string | null
          created_by: string | null
          deleted_at: string | null
          id: string
          logo_url: string | null
          metadata: Json | null
          name: string
          slug: string
          type: Database["public"]["Enums"]["account_type"]
          updated_at: string | null
          website: string | null
        }
        Insert: {
          billing_email?: string | null
          country?: string | null
          created_at?: string | null
          created_by?: string | null
          deleted_at?: string | null
          id?: string
          logo_url?: string | null
          metadata?: Json | null
          name: string
          slug: string
          type?: Database["public"]["Enums"]["account_type"]
          updated_at?: string | null
          website?: string | null
        }
        Update: {
          billing_email?: string | null
          country?: string | null
          created_at?: string | null
          created_by?: string | null
          deleted_at?: string | null
          id?: string
          logo_url?: string | null
          metadata?: Json | null
          name?: string
          slug?: string
          type?: Database["public"]["Enums"]["account_type"]
          updated_at?: string | null
          website?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "accounts_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      accounts_memberships: {
        Row: {
          account_id: string
          created_at: string | null
          invited_by: string | null
          role: Database["public"]["Enums"]["membership_role"]
          updated_at: string | null
          user_id: string
        }
        Insert: {
          account_id: string
          created_at?: string | null
          invited_by?: string | null
          role?: Database["public"]["Enums"]["membership_role"]
          updated_at?: string | null
          user_id: string
        }
        Update: {
          account_id?: string
          created_at?: string | null
          invited_by?: string | null
          role?: Database["public"]["Enums"]["membership_role"]
          updated_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "accounts_memberships_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "accounts_memberships_invited_by_fkey"
            columns: ["invited_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "accounts_memberships_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      announcements: {
        Row: {
          body: string | null
          created_at: string
          created_by: string | null
          id: string
          link: string | null
          title: string
          type: string
        }
        Insert: {
          body?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          link?: string | null
          title: string
          type?: string
        }
        Update: {
          body?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          link?: string | null
          title?: string
          type?: string
        }
        Relationships: []
      }
      api_keys: {
        Row: {
          account_id: string
          created_at: string
          created_by: string | null
          expires_at: string | null
          id: string
          key_hash: string
          key_prefix: string
          last_used_at: string | null
          name: string
          revoked_at: string | null
        }
        Insert: {
          account_id: string
          created_at?: string
          created_by?: string | null
          expires_at?: string | null
          id?: string
          key_hash: string
          key_prefix: string
          last_used_at?: string | null
          name: string
          revoked_at?: string | null
        }
        Update: {
          account_id?: string
          created_at?: string
          created_by?: string | null
          expires_at?: string | null
          id?: string
          key_hash?: string
          key_prefix?: string
          last_used_at?: string | null
          name?: string
          revoked_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "api_keys_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      auth_recovery_codes: {
        Row: {
          code_hash: string
          created_at: string
          id: string
          recovery_completed_at: string | null
          recovery_factor_ids: string[] | null
          used_at: string | null
          user_id: string
        }
        Insert: {
          code_hash: string
          created_at?: string
          id?: string
          recovery_completed_at?: string | null
          recovery_factor_ids?: string[] | null
          used_at?: string | null
          user_id: string
        }
        Update: {
          code_hash?: string
          created_at?: string
          id?: string
          recovery_completed_at?: string | null
          recovery_factor_ids?: string[] | null
          used_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      documents: {
        Row: {
          account_id: string
          content: string
          created_at: string
          created_by: string | null
          deleted_at: string | null
          description: string | null
          id: string
          name: string
          project_id: string
          revision: number
          updated_at: string
        }
        Insert: {
          account_id: string
          content?: string
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          description?: string | null
          id?: string
          name: string
          project_id: string
          revision?: number
          updated_at?: string
        }
        Update: {
          account_id?: string
          content?: string
          created_at?: string
          created_by?: string | null
          deleted_at?: string | null
          description?: string | null
          id?: string
          name?: string
          project_id?: string
          revision?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "documents_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "documents_project_account_fkey"
            columns: ["project_id", "account_id"]
            isOneToOne: false
            referencedRelation: "projects"
            referencedColumns: ["id", "account_id"]
          },
        ]
      }
      feature_flag_overrides: {
        Row: {
          account_id: string
          created_at: string
          enabled: boolean
          flag_name: string
          id: string
          updated_at: string
        }
        Insert: {
          account_id: string
          created_at?: string
          enabled: boolean
          flag_name: string
          id?: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          created_at?: string
          enabled?: boolean
          flag_name?: string
          id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "feature_flag_overrides_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "feature_flag_overrides_flag_name_fkey"
            columns: ["flag_name"]
            isOneToOne: false
            referencedRelation: "feature_flags"
            referencedColumns: ["name"]
          },
        ]
      }
      feature_flags: {
        Row: {
          created_at: string
          description: string
          enabled: boolean
          id: string
          name: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          description: string
          enabled?: boolean
          id?: string
          name: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string
          enabled?: boolean
          id?: string
          name?: string
          updated_at?: string
        }
        Relationships: []
      }
      impersonation_sessions: {
        Row: {
          admin_id: string
          ended_at: string | null
          ended_reason: string | null
          expires_at: string
          id: string
          ip_address: unknown
          reason: string
          started_at: string
          target_user_id: string
          user_agent: string | null
        }
        Insert: {
          admin_id: string
          ended_at?: string | null
          ended_reason?: string | null
          expires_at: string
          id?: string
          ip_address?: unknown
          reason: string
          started_at?: string
          target_user_id: string
          user_agent?: string | null
        }
        Update: {
          admin_id?: string
          ended_at?: string | null
          ended_reason?: string | null
          expires_at?: string
          id?: string
          ip_address?: unknown
          reason?: string
          started_at?: string
          target_user_id?: string
          user_agent?: string | null
        }
        Relationships: []
      }
      invitations: {
        Row: {
          account_id: string
          created_at: string | null
          email: string
          expires_at: string | null
          id: string
          invited_by: string | null
          role: Database["public"]["Enums"]["membership_role"]
          status: Database["public"]["Enums"]["invitation_status"] | null
          token_hash: string
          updated_at: string | null
        }
        Insert: {
          account_id: string
          created_at?: string | null
          email: string
          expires_at?: string | null
          id?: string
          invited_by?: string | null
          role?: Database["public"]["Enums"]["membership_role"]
          status?: Database["public"]["Enums"]["invitation_status"] | null
          token_hash: string
          updated_at?: string | null
        }
        Update: {
          account_id?: string
          created_at?: string | null
          email?: string
          expires_at?: string | null
          id?: string
          invited_by?: string | null
          role?: Database["public"]["Enums"]["membership_role"]
          status?: Database["public"]["Enums"]["invitation_status"] | null
          token_hash?: string
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "invitations_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "invitations_invited_by_fkey"
            columns: ["invited_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      memberships_history: {
        Row: {
          account_id: string
          action: string
          actor_id: string | null
          created_at: string
          id: number
          metadata: Json | null
          role: Database["public"]["Enums"]["membership_role"]
          user_id: string
        }
        Insert: {
          account_id: string
          action: string
          actor_id?: string | null
          created_at?: string
          id?: never
          metadata?: Json | null
          role: Database["public"]["Enums"]["membership_role"]
          user_id: string
        }
        Update: {
          account_id?: string
          action?: string
          actor_id?: string | null
          created_at?: string
          id?: never
          metadata?: Json | null
          role?: Database["public"]["Enums"]["membership_role"]
          user_id?: string
        }
        Relationships: []
      }
      notifications: {
        Row: {
          body: string | null
          created_at: string
          id: string
          link: string | null
          read_at: string | null
          title: string
          type: string
          user_id: string
        }
        Insert: {
          body?: string | null
          created_at?: string
          id?: string
          link?: string | null
          read_at?: string | null
          title: string
          type: string
          user_id: string
        }
        Update: {
          body?: string | null
          created_at?: string
          id?: string
          link?: string | null
          read_at?: string | null
          title?: string
          type?: string
          user_id?: string
        }
        Relationships: []
      }
      platform_admins: {
        Row: {
          created_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          user_id?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          active_account_id: string | null
          analytics_consent: boolean | null
          avatar_url: string | null
          bio: string | null
          birth_date: string | null
          company: string | null
          created_at: string | null
          deleted_at: string | null
          display_name: string | null
          family_name: string | null
          given_name: string | null
          id: string
          locale: string | null
          metadata: Json | null
          onboarding_completed: boolean | null
          organization_entry_state: string
          pending_deletion: boolean
          phone_number: string | null
          timezone: string | null
          updated_at: string | null
          website_url: string | null
        }
        Insert: {
          active_account_id?: string | null
          analytics_consent?: boolean | null
          avatar_url?: string | null
          bio?: string | null
          birth_date?: string | null
          company?: string | null
          created_at?: string | null
          deleted_at?: string | null
          display_name?: string | null
          family_name?: string | null
          given_name?: string | null
          id: string
          locale?: string | null
          metadata?: Json | null
          onboarding_completed?: boolean | null
          organization_entry_state?: string
          pending_deletion?: boolean
          phone_number?: string | null
          timezone?: string | null
          updated_at?: string | null
          website_url?: string | null
        }
        Update: {
          active_account_id?: string | null
          analytics_consent?: boolean | null
          avatar_url?: string | null
          bio?: string | null
          birth_date?: string | null
          company?: string | null
          created_at?: string | null
          deleted_at?: string | null
          display_name?: string | null
          family_name?: string | null
          given_name?: string | null
          id?: string
          locale?: string | null
          metadata?: Json | null
          onboarding_completed?: boolean | null
          organization_entry_state?: string
          pending_deletion?: boolean
          phone_number?: string | null
          timezone?: string | null
          updated_at?: string | null
          website_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "profiles_active_account_id_fkey"
            columns: ["active_account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      projects: {
        Row: {
          account_id: string
          color: string | null
          created_at: string | null
          created_by: string | null
          deleted_at: string | null
          description: string | null
          id: string
          metadata: Json | null
          name: string
          slug: string
          status: Database["public"]["Enums"]["project_status"]
          type: Database["public"]["Enums"]["project_type"]
          updated_at: string | null
        }
        Insert: {
          account_id: string
          color?: string | null
          created_at?: string | null
          created_by?: string | null
          deleted_at?: string | null
          description?: string | null
          id?: string
          metadata?: Json | null
          name: string
          slug: string
          status?: Database["public"]["Enums"]["project_status"]
          type?: Database["public"]["Enums"]["project_type"]
          updated_at?: string | null
        }
        Update: {
          account_id?: string
          color?: string | null
          created_at?: string | null
          created_by?: string | null
          deleted_at?: string | null
          description?: string | null
          id?: string
          metadata?: Json | null
          name?: string
          slug?: string
          status?: Database["public"]["Enums"]["project_status"]
          type?: Database["public"]["Enums"]["project_type"]
          updated_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "projects_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "projects_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      robot_contacts: {
        Row: {
          account_id: string
          created_at: string
          id: string
          name: string
          phone: string
          priority: number
          relationship: string | null
          updated_at: string
        }
        Insert: {
          account_id: string
          created_at?: string
          id?: string
          name: string
          phone: string
          priority?: number
          relationship?: string | null
          updated_at?: string
        }
        Update: {
          account_id?: string
          created_at?: string
          id?: string
          name?: string
          phone?: string
          priority?: number
          relationship?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "robot_contacts_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      robot_memories: {
        Row: {
          account_id: string
          created_at: string
          entity: string
          id: string
          key_fact: string
          name: string
          updated_at: string
        }
        Insert: {
          account_id: string
          created_at?: string
          entity: string
          id?: string
          key_fact: string
          name: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          created_at?: string
          entity?: string
          id?: string
          key_fact?: string
          name?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "robot_memories_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      robot_routines: {
        Row: {
          account_id: string
          activity_type: string
          created_at: string
          description: string | null
          id: string
          message: string | null
          time: string
          updated_at: string
        }
        Insert: {
          account_id: string
          activity_type: string
          created_at?: string
          description?: string | null
          id?: string
          message?: string | null
          time: string
          updated_at?: string
        }
        Update: {
          account_id?: string
          activity_type?: string
          created_at?: string
          description?: string | null
          id?: string
          message?: string | null
          time?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "robot_routines_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      webhook_deliveries: {
        Row: {
          account_id: string
          attempts: number
          created_at: string
          delivered_at: string | null
          endpoint_id: string
          event_type: string
          id: string
          last_error: string | null
          last_status_code: number | null
          lease_expires_at: string | null
          lease_owner: string | null
          lease_token: string | null
          next_retry_at: string | null
          payload: Json
          request_id: number | null
          status: Database["public"]["Enums"]["webhook_delivery_status"]
        }
        Insert: {
          account_id: string
          attempts?: number
          created_at?: string
          delivered_at?: string | null
          endpoint_id: string
          event_type: string
          id?: string
          last_error?: string | null
          last_status_code?: number | null
          lease_expires_at?: string | null
          lease_owner?: string | null
          lease_token?: string | null
          next_retry_at?: string | null
          payload?: Json
          request_id?: number | null
          status?: Database["public"]["Enums"]["webhook_delivery_status"]
        }
        Update: {
          account_id?: string
          attempts?: number
          created_at?: string
          delivered_at?: string | null
          endpoint_id?: string
          event_type?: string
          id?: string
          last_error?: string | null
          last_status_code?: number | null
          lease_expires_at?: string | null
          lease_owner?: string | null
          lease_token?: string | null
          next_retry_at?: string | null
          payload?: Json
          request_id?: number | null
          status?: Database["public"]["Enums"]["webhook_delivery_status"]
        }
        Relationships: [
          {
            foreignKeyName: "webhook_deliveries_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "webhook_deliveries_endpoint_id_fkey"
            columns: ["endpoint_id"]
            isOneToOne: false
            referencedRelation: "webhook_endpoints"
            referencedColumns: ["id"]
          },
        ]
      }
      webhook_endpoints: {
        Row: {
          account_id: string
          created_at: string
          description: string | null
          enabled: boolean
          events: string[]
          id: string
          secret_id: string
          updated_at: string
          url: string
          version: number
        }
        Insert: {
          account_id: string
          created_at?: string
          description?: string | null
          enabled?: boolean
          events: string[]
          id?: string
          secret_id: string
          updated_at?: string
          url: string
          version?: number
        }
        Update: {
          account_id?: string
          created_at?: string
          description?: string | null
          enabled?: boolean
          events?: string[]
          id?: string
          secret_id?: string
          updated_at?: string
          url?: string
          version?: number
        }
        Relationships: [
          {
            foreignKeyName: "webhook_endpoints_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      accept_invitation: {
        Args: { p_token: string }
        Returns: {
          account_id: string
          invited_by: string
        }[]
      }
      admin_list_accounts: {
        Args: {
          p_cursor_created_at?: string
          p_cursor_id?: string
          p_limit?: number
          p_search?: string
        }
        Returns: {
          account_id: string
          created_at: string
          member_count: number
          name: string
          owner_email: string
          owner_id: string
          plan_slug: string
          slug: string
          subscription_status: Database["billing"]["Enums"]["subscription_status"]
          type: Database["public"]["Enums"]["account_type"]
        }[]
      }
      admit_account_api_request: {
        Args: { p_client_ip: unknown; p_key_hash?: string }
        Returns: {
          account_id: string
          decision: string
          retry_after_seconds: number
        }[]
      }
      apply_billing_reconciliation_snapshot: {
        Args: {
          p_account_id: string
          p_cancel_at_period_end: boolean
          p_current_period_end: string
          p_current_period_start: string
          p_expected_subscription_updated_at: string
          p_external_customer_id: string
          p_external_event_id: string
          p_external_subscription_id: string
          p_payload: Json
          p_plan_id: string
          p_provider: string
          p_status: Database["billing"]["Enums"]["subscription_status"]
        }
        Returns: string
      }
      apply_billing_recovery_result: {
        Args: { p_job_id: string; p_lease_token: string; p_result: Json }
        Returns: {
          anomaly_created: boolean
          status: string
        }[]
      }
      apply_invoice_paid: {
        Args: {
          p_account_id: string
          p_amount_paid: number
          p_currency: string
          p_external_event_id: string
          p_external_invoice_id: string
          p_external_payment_id: string
          p_external_subscription_id: string
          p_hosted_url: string
          p_paid_at: string
          p_payload: Json
          p_pdf_url: string
          p_period_end: string
          p_period_start: string
          p_provider: string
        }
        Returns: string
      }
      apply_invoice_payment_failed: {
        Args: {
          p_account_id: string
          p_amount: number
          p_attempted_at: string
          p_currency: string
          p_external_event_id: string
          p_external_invoice_id: string
          p_external_payment_id: string
          p_external_subscription_id: string
          p_failure_code: string
          p_failure_message: string
          p_payload: Json
          p_provider: string
          p_status: string
        }
        Returns: string
      }
      apply_payment_recovered: {
        Args: {
          p_account_id: string
          p_amount: number
          p_currency: string
          p_external_event_id: string
          p_external_invoice_id: string
          p_external_payment_id: string
          p_external_subscription_id: string
          p_payload: Json
          p_provider: string
          p_recovered_at: string
          p_status: string
        }
        Returns: string
      }
      apply_subscription_canceled: {
        Args: {
          p_access_until: string
          p_account_id: string
          p_canceled_at: string
          p_external_event_id: string
          p_external_subscription_id: string
          p_payload: Json
          p_provider: string
        }
        Returns: string
      }
      apply_subscription_created: {
        Args: {
          p_account_id: string
          p_cancel_at_period_end: boolean
          p_current_period_end: string
          p_current_period_start: string
          p_external_customer_id: string
          p_external_event_id: string
          p_external_subscription_id: string
          p_payload: Json
          p_plan_id: string
          p_provider: string
          p_status: Database["billing"]["Enums"]["subscription_status"]
        }
        Returns: string
      }
      apply_subscription_updated: {
        Args: {
          p_account_id: string
          p_cancel_at_period_end: boolean
          p_current_period_end: string
          p_current_period_start: string
          p_external_customer_id: string
          p_external_event_id: string
          p_external_subscription_id: string
          p_payload: Json
          p_plan_id: string
          p_provider: string
          p_status: Database["billing"]["Enums"]["subscription_status"]
        }
        Returns: string
      }
      attach_billing_checkout_remote: {
        Args: {
          p_checkout_url: string
          p_external_subscription_id: string
          p_intent_id: string
        }
        Returns: string
      }
      begin_impersonation_session: {
        Args: { p_reason: string; p_target_user_id: string }
        Returns: {
          admin_id: string
          ended_at: string | null
          ended_reason: string | null
          expires_at: string
          id: string
          ip_address: unknown
          reason: string
          started_at: string
          target_user_id: string
          user_agent: string | null
        }
        SetofOptions: {
          from: "*"
          to: "impersonation_sessions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      begin_mfa_recovery: {
        Args: { p_code: string }
        Returns: {
          factor_ids: string[]
          recovery_id: string
        }[]
      }
      broadcast_alert_email: {
        Args: { p_body: string; p_subject: string }
        Returns: number
      }
      change_member_role: {
        Args: {
          p_account_id: string
          p_role: Database["public"]["Enums"]["membership_role"]
          p_user_id: string
        }
        Returns: undefined
      }
      check_request: { Args: never; Returns: undefined }
      claim_billing_reconciliation_candidates: {
        Args: {
          p_batch_size: number
          p_visibility_seconds: number
          p_worker_id: string
        }
        Returns: {
          account_id: string
          external_subscription_id: string
          invoice_watermark: string
          provider: string
          scan_cursor: string
          scan_watermark: string
          subscription_id: string
          subscription_updated_at: string
        }[]
      }
      claim_billing_recovery_jobs: {
        Args: { p_batch_size: number; p_visibility_seconds: number }
        Returns: {
          attempt_count: number
          id: string
          lease_expires_at: string
          lease_token: string
          provider: string
          reason: string
          resource_id: string
          resource_type: string
        }[]
      }
      claim_webhook_deliveries: {
        Args: {
          p_batch_size: number
          p_visibility_seconds: number
          p_worker_id: string
        }
        Returns: {
          attempt: number
          body_text: string
          canonical_url: string
          delivery_id: string
          endpoint_version: number
          headers: Json
          lease_token: string
        }[]
      }
      complete_billing_reconciliation_candidate: {
        Args: {
          p_error_code: string
          p_next_cursor: string
          p_outcome: string
          p_provider_watermark: string
          p_subscription_id: string
          p_worker_id: string
        }
        Returns: string
      }
      complete_billing_recovery_job: {
        Args: {
          p_job_id: string
          p_last_error_code?: string
          p_outcome: string
        }
        Returns: {
          anomaly_created: boolean
          status: string
        }[]
      }
      complete_mfa_recovery: {
        Args: { p_recovery_id: string; p_user_id: string }
        Returns: boolean
      }
      complete_onboarding: { Args: never; Returns: undefined }
      complete_webhook_delivery: {
        Args: {
          p_delivery_id: string
          p_error_code?: string
          p_http_status?: number
          p_lease_token: string
          p_outcome: string
        }
        Returns: undefined
      }
      consume_recovery_code: { Args: { p_code: string }; Returns: boolean }
      count_unused_recovery_codes: { Args: never; Returns: number }
      create_api_key: {
        Args: { p_account_id: string; p_expires_at?: string; p_name: string }
        Returns: {
          id: string
          key: string
        }[]
      }
      create_billing_provisional_subscription: {
        Args: {
          p_account_id: string
          p_external_preapproval_id: string
          p_plan_id: string
        }
        Returns: string
      }
      create_team: { Args: { p_name: string }; Returns: string }
      create_webhook_endpoint: {
        Args: {
          p_account_id: string
          p_description?: string
          p_events: string[]
          p_url: string
        }
        Returns: {
          id: string
          secret: string
        }[]
      }
      create_webhook_endpoint_validated: {
        Args: {
          p_account_id: string
          p_description: string
          p_events: string[]
          p_url: string
          p_validation_ticket: string
        }
        Returns: {
          id: string
          secret: string
        }[]
      }
      custom_access_token_hook: { Args: { event: Json }; Returns: Json }
      delete_my_account: { Args: never; Returns: undefined }
      delete_webhook_endpoint: {
        Args: { p_endpoint_id: string }
        Returns: undefined
      }
      email_auth_recipient_state: {
        Args: { p_email: string }
        Returns: string
      }
      end_impersonation_session: {
        Args: { p_reason?: string; p_session_id: string }
        Returns: undefined
      }
      enqueue_billing_recovery_job: {
        Args: {
          p_external_event_id: string
          p_provider: string
          p_reason: string
          p_resource_id: string
          p_resource_type: string
        }
        Returns: string
      }
      ensure_initial_organization: { Args: never; Returns: string }
      export_my_data: { Args: never; Returns: Json }
      generate_recovery_codes: { Args: never; Returns: string[] }
      get_account_audit_logs: {
        Args: {
          p_account_id: string
          p_action?: Database["audit"]["Enums"]["action_type"]
          p_cursor_created_at?: string
          p_cursor_id?: number
          p_limit?: number
          p_resource_type?: string
        }
        Returns: {
          action: Database["audit"]["Enums"]["action_type"]
          actor_id: string
          actor_name: string
          avatar_url: string
          created_at: string
          id: number
          resource_id: string
          resource_type: string
        }[]
      }
      get_account_entitlements: {
        Args: { p_account_id: string }
        Returns: {
          features: Json
          limits: Json
          plan_slug: string
        }[]
      }
      get_account_id_by_external_subscription: {
        Args: { p_external_subscription_id: string }
        Returns: string
      }
      get_account_subscription: {
        Args: { p_account_id: string }
        Returns: {
          cancel_at_period_end: boolean
          current_period_end: string
          features: Json
          plan_name: string
          plan_slug: string
          status: Database["billing"]["Enums"]["subscription_status"]
        }[]
      }
      get_active_plans: {
        Args: never
        Returns: {
          currency: string
          description: string
          features: Json
          interval: Database["billing"]["Enums"]["plan_interval"]
          limits: Json
          name: string
          price: number
          slug: string
          trial_days: number
        }[]
      }
      get_admin_account: {
        Args: { p_account_id: string }
        Returns: {
          account_id: string
          created_at: string
          member_count: number
          name: string
          owner_email: string
          owner_id: string
          plan_slug: string
          slug: string
          subscription_status: Database["billing"]["Enums"]["subscription_status"]
          type: Database["public"]["Enums"]["account_type"]
        }[]
      }
      get_billing_checkout_confirmation: {
        Args: { p_account_id: string; p_external_subscription_id: string }
        Returns: {
          external_subscription_id: string
          state: string
          status: Database["billing"]["Enums"]["subscription_status"]
        }[]
      }
      get_billing_overview: {
        Args: { p_account_id: string }
        Returns: {
          cancel_at_period_end: boolean
          current_period_end: string
          external_subscription_id: string
          plan_interval: Database["billing"]["Enums"]["plan_interval"]
          plan_name: string
          plan_slug: string
          provider: string
          status: Database["billing"]["Enums"]["subscription_status"]
          trial_end: string
        }[]
      }
      get_billing_payment_health: {
        Args: { p_account_id: string }
        Returns: {
          last_attempt_at: string
          last_failure_code: string
          state: string
        }[]
      }
      get_billing_provider_price: {
        Args: {
          p_currency: string
          p_interval: Database["billing"]["Enums"]["plan_interval"]
          p_plan_slug: string
          p_provider: string
        }
        Returns: {
          amount: number
          currency: string
          external_price_id: string
          id: string
          interval: Database["billing"]["Enums"]["plan_interval"]
          plan_id: string
          plan_slug: string
          provider: string
        }[]
      }
      get_email_worker_health: {
        Args: never
        Returns: {
          dead_lettered_recent: number
          error_msg: string
          invoked_at: string
          oldest_msg_age_sec: number
          queue_length: number
          status_code: number
          timed_out: boolean
        }[]
      }
      get_my_account_id: { Args: never; Returns: string }
      get_my_account_role: {
        Args: { p_account_id: string }
        Returns: Database["public"]["Enums"]["membership_role"]
      }
      get_my_accounts: {
        Args: never
        Returns: {
          account_id: string
          country: string
          logo_url: string
          name: string
          role: Database["public"]["Enums"]["membership_role"]
          slug: string
          type: Database["public"]["Enums"]["account_type"]
          website: string
        }[]
      }
      get_my_organization_quota: {
        Args: never
        Returns: {
          organization_limit: number
          owned_count: number
        }[]
      }
      get_plan_provider_id: {
        Args: {
          p_interval: Database["billing"]["Enums"]["plan_interval"]
          p_provider: string
          p_slug: string
        }
        Returns: string
      }
      get_platform_audit_logs: {
        Args: {
          p_account_id?: string
          p_action?: Database["audit"]["Enums"]["action_type"]
          p_actor_id?: string
          p_cursor_created_at?: string
          p_cursor_id?: number
          p_limit?: number
          p_resource_type?: string
        }
        Returns: {
          account_id: string
          action: Database["audit"]["Enums"]["action_type"]
          actor_id: string
          actor_name: string
          created_at: string
          id: number
          impersonator_id: string
          resource_id: string
          resource_type: string
        }[]
      }
      invitation_recipient_exists: {
        Args: { p_email: string }
        Returns: boolean
      }
      invite_members: {
        Args: {
          p_account_id: string
          p_emails: string[]
          p_role?: Database["public"]["Enums"]["membership_role"]
        }
        Returns: {
          email: string
          token: string
        }[]
      }
      is_flag_enabled: {
        Args: { p_account_id: string; p_flag_name: string }
        Returns: boolean
      }
      issue_webhook_url_validation: {
        Args: { p_reservation_id: string }
        Returns: string
      }
      leave_team: { Args: { p_account_id: string }; Returns: undefined }
      list_account_invoices: {
        Args: {
          p_account_id: string
          p_cursor_created_at?: string
          p_cursor_id?: string
          p_limit?: number
        }
        Returns: {
          amount_paid: number
          created_at: string
          currency: string
          hosted_url: string
          id: string
          number: string
          pdf_url: string
          status: Database["billing"]["Enums"]["invoice_status"]
          total: number
        }[]
      }
      list_api_keys: {
        Args: { p_account_id: string }
        Returns: {
          created_at: string
          expires_at: string
          id: string
          key_prefix: string
          last_used_at: string
          name: string
          revoked_at: string
        }[]
      }
      list_my_sessions: {
        Args: never
        Returns: {
          aal: string
          created_at: string
          id: string
          ip: string
          not_after: string
          updated_at: string
          user_agent: string
        }[]
      }
      list_team_members: {
        Args: { p_account_id: string }
        Returns: {
          avatar_url: string
          display_name: string
          email: string
          family_name: string
          given_name: string
          invitation_id: string
          joined_at: string
          role: string
          status: string
          user_id: string
        }[]
      }
      list_webhook_deliveries: {
        Args: {
          p_account_id: string
          p_cursor_created_at?: string
          p_cursor_id?: string
          p_endpoint_id?: string
          p_limit?: number
        }
        Returns: {
          attempts: number
          created_at: string
          delivered_at: string
          endpoint_id: string
          event_type: string
          id: string
          last_error: string
          last_status_code: number
          status: Database["public"]["Enums"]["webhook_delivery_status"]
        }[]
      }
      list_webhook_endpoints: {
        Args: { p_account_id: string }
        Returns: {
          created_at: string
          description: string
          enabled: boolean
          events: string[]
          id: string
          updated_at: string
          url: string
        }[]
      }
      mark_billing_checkout_failed: {
        Args: {
          p_failure_code: string
          p_intent_id: string
          p_outcome_unknown: boolean
        }
        Returns: string
      }
      mark_notifications_read: { Args: { p_ids: string[] }; Returns: undefined }
      phone_auth_recipient: { Args: { p_phone: string }; Returns: string }
      publish_announcement: {
        Args: {
          p_body?: string
          p_link?: string
          p_title: string
          p_type: string
        }
        Returns: {
          body: string | null
          created_at: string
          created_by: string | null
          id: string
          link: string | null
          title: string
          type: string
        }
        SetofOptions: {
          from: "*"
          to: "announcements"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      record_billing_worker_result: {
        Args: {
          p_mode: string
          p_request_id: string
          p_status_code: number
          p_summary: Json
        }
        Returns: string
      }
      remove_member: {
        Args: { p_account_id: string; p_user_id: string }
        Returns: boolean
      }
      rename_account: {
        Args: { p_account_id: string; p_name: string }
        Returns: undefined
      }
      replace_robot_config: {
        Args: {
          p_account_id: string
          p_contacts: Json
          p_memories: Json
          p_routines: Json
        }
        Returns: undefined
      }
      request_account_deletion: { Args: never; Returns: undefined }
      reserve_billing_checkout: {
        Args: { p_account_id: string; p_plan_id: string; p_provider: string }
        Returns: {
          action: string
          intent_id: string
          url: string
        }[]
      }
      reserve_webhook_url_validation: {
        Args: {
          p_account_id: string
          p_actor_id: string
          p_canonical_url?: string
          p_endpoint_id?: string
          p_expected_version?: number
          p_operation: string
        }
        Returns: string
      }
      resolve_billing_checkout_reference: {
        Args: {
          p_external_reference: string
          p_external_subscription_id: string
        }
        Returns: {
          account_id: string
          checkout_intent_id: string
          subscription_id: string
        }[]
      }
      resolve_billing_plan_by_external_price: {
        Args: { p_external_price_id: string; p_provider: string }
        Returns: {
          interval: Database["billing"]["Enums"]["plan_interval"]
          plan_id: string
          plan_slug: string
        }[]
      }
      revoke_api_key: { Args: { p_key_id: string }; Returns: undefined }
      revoke_invitation: {
        Args: { p_invitation_id: string }
        Returns: undefined
      }
      revoke_my_session: { Args: { p_session_id: string }; Returns: undefined }
      saml_admission_status: {
        Args: { p_invitation_token: string }
        Returns: string
      }
      saml_provider_for_organization: {
        Args: { p_slug: string }
        Returns: string
      }
      save_document_revision: {
        Args: {
          p_content: string
          p_document_id: string
          p_expected_revision: number
        }
        Returns: {
          revision: number
        }[]
      }
      set_account_logo: {
        Args: { p_account_id: string; p_path?: string }
        Returns: undefined
      }
      switch_account: { Args: { p_account_id: string }; Returns: undefined }
      transfer_ownership: {
        Args: { p_account_id: string; p_new_owner: string }
        Returns: undefined
      }
      update_account_info: {
        Args: {
          p_account_id: string
          p_country?: string
          p_name: string
          p_slug: string
          p_website?: string
        }
        Returns: undefined
      }
      update_my_profile: {
        Args: {
          p_avatar_url?: string
          p_bio?: string
          p_birth_date?: string
          p_company?: string
          p_family_name?: string
          p_given_name?: string
          p_locale?: string
          p_phone_number?: string
          p_timezone?: string
          p_website_url?: string
        }
        Returns: {
          active_account_id: string | null
          analytics_consent: boolean | null
          avatar_url: string | null
          bio: string | null
          birth_date: string | null
          company: string | null
          created_at: string | null
          deleted_at: string | null
          display_name: string | null
          family_name: string | null
          given_name: string | null
          id: string
          locale: string | null
          metadata: Json | null
          onboarding_completed: boolean | null
          organization_entry_state: string
          pending_deletion: boolean
          phone_number: string | null
          timezone: string | null
          updated_at: string | null
          website_url: string | null
        }
        SetofOptions: {
          from: "*"
          to: "profiles"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      update_webhook_endpoint: {
        Args: {
          p_description?: string
          p_enabled: boolean
          p_endpoint_id: string
          p_events: string[]
          p_url: string
        }
        Returns: undefined
      }
      update_webhook_endpoint_validated: {
        Args: {
          p_description: string
          p_enabled: boolean
          p_endpoint_id: string
          p_events: string[]
          p_expected_version: number
          p_url: string
          p_validation_ticket: string
        }
        Returns: undefined
      }
      upsert_billing_financial_anomaly: {
        Args: {
          p_account_id?: string
          p_affected_amount?: number
          p_anomaly_type: string
          p_currency?: string
          p_external_resource_id: string
          p_observed_status?: string
          p_original_amount?: number
          p_provider: string
          p_subscription_id?: string
        }
        Returns: string
      }
      verify_api_key: { Args: { p_key_hash: string }; Returns: string }
    }
    Enums: {
      account_type: "personal" | "team"
      invitation_status: "pending" | "accepted" | "revoked" | "expired"
      membership_role: "owner" | "admin" | "member" | "viewer"
      project_status: "active" | "paused" | "draft"
      project_type: "docs" | "automation" | "agent"
      webhook_delivery_status: "pending" | "success" | "failed" | "exhausted"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  audit: {
    Enums: {
      action_type: [
        "create",
        "update",
        "delete",
        "login",
        "logout",
        "invite",
        "role_change",
        "subscription_change",
        "payment",
        "export",
        "impersonate_start",
        "impersonate_end",
      ],
    },
  },
  billing: {
    Enums: {
      invoice_status: ["draft", "open", "paid", "void", "uncollectible"],
      payment_method_type: ["card", "bank_transfer", "wallet", "other"],
      plan_interval: ["month", "year", "one_time"],
      subscription_item_type: ["flat", "per_seat", "metered", "tiered"],
      subscription_status: [
        "trialing",
        "active",
        "past_due",
        "canceled",
        "paused",
        "unpaid",
        "incomplete",
      ],
    },
  },
  public: {
    Enums: {
      account_type: ["personal", "team"],
      invitation_status: ["pending", "accepted", "revoked", "expired"],
      membership_role: ["owner", "admin", "member", "viewer"],
      project_status: ["active", "paused", "draft"],
      project_type: ["docs", "automation", "agent"],
      webhook_delivery_status: ["pending", "success", "failed", "exhausted"],
    },
  },
} as const

