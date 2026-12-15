export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  public: {
    Tables: {
      api_keys: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          key_hash: string
          label: string | null
          last_used_at: string | null
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          key_hash: string
          label?: string | null
          last_used_at?: string | null
          user_id?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          key_hash?: string
          label?: string | null
          last_used_at?: string | null
          user_id?: string
        }
        Relationships: []
      }
      campaign_email_accounts: {
        Row: {
          campaign_id: string
          email_account_id: string
          can_send_new_leads: boolean
          can_send_follow_ups: boolean
        }
        Insert: {
          campaign_id: string
          email_account_id: string
          can_send_new_leads?: boolean
          can_send_follow_ups?: boolean
        }
        Update: {
          campaign_id?: string
          email_account_id?: string
          can_send_new_leads?: boolean
          can_send_follow_ups?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "campaign_email_accounts_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaign_email_accounts_email_account_id_fkey"
            columns: ["email_account_id"]
            isOneToOne: false
            referencedRelation: "email_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      campaign_leads: {
        Row: {
          campaign_id: string
          conversation_monitoring: boolean
          current_step: number
          email_account_id: string | null
          id: string
          last_message_id: string | null
          lead_id: string
          next_send_at: string | null
          replied_at: string | null
          last_reply_checked_at: string | null
          last_thread_synced_at: string | null
          status: "pending" | "active" | "replied" | "bounced" | "paused" | "completed"
          thread_id: string | null
        }
        Insert: {
          campaign_id: string
          conversation_monitoring?: boolean
          current_step?: number
          email_account_id?: string | null
          id?: string
          last_message_id?: string | null
          lead_id: string
          next_send_at?: string | null
          replied_at?: string | null
          last_reply_checked_at?: string | null
          last_thread_synced_at?: string | null
          status?: "pending" | "active" | "replied" | "bounced" | "paused" | "completed"
          thread_id?: string | null
        }
        Update: {
          campaign_id?: string
          conversation_monitoring?: boolean
          current_step?: number
          email_account_id?: string | null
          id?: string
          last_message_id?: string | null
          lead_id?: string
          next_send_at?: string | null
          replied_at?: string | null
          last_reply_checked_at?: string | null
          last_thread_synced_at?: string | null
          status?: "pending" | "active" | "replied" | "bounced" | "paused" | "completed"
          thread_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "campaign_leads_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaign_leads_email_account_id_fkey"
            columns: ["email_account_id"]
            isOneToOne: false
            referencedRelation: "email_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaign_leads_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
        ]
      }
      campaign_steps: {
        Row: {
          body_template: string
          campaign_id: string
          delay_days: number
          id: string
          step_order: number
          subject_template: string
        }
        Insert: {
          body_template: string
          campaign_id: string
          delay_days?: number
          id?: string
          step_order: number
          subject_template: string
        }
        Update: {
          body_template?: string
          campaign_id?: string
          delay_days?: number
          id?: string
          step_order?: number
          subject_template?: string
        }
        Relationships: [
          {
            foreignKeyName: "campaign_steps_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
        ]
      }
      campaigns: {
        Row: {
          created_at: string
          id: string
          name: string
          status: "draft" | "active" | "paused" | "completed"
          timezone: string
          working_days: number[]
          working_hours_end: string
          working_hours_start: string
          stop_on_auto_reply: boolean
          send_priority: "new_leads" | "follow_ups"
          limit_emails_per_company: number | null
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          status?: "draft" | "active" | "paused" | "completed"
          timezone?: string
          working_days?: number[]
          working_hours_end?: string
          working_hours_start?: string
          stop_on_auto_reply?: boolean
          send_priority?: "new_leads" | "follow_ups"
          limit_emails_per_company?: number | null
          user_id?: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          status?: "draft" | "active" | "paused" | "completed"
          timezone?: string
          working_days?: number[]
          working_hours_end?: string
          working_hours_start?: string
          stop_on_auto_reply?: boolean
          send_priority?: "new_leads" | "follow_ups"
          limit_emails_per_company?: number | null
          user_id?: string
        }
        Relationships: []
      }
      email_accounts: {
        Row: {
          created_at: string
          daily_send_count: number
          daily_send_limit: number
          display_name: string | null
          email_address: string
          error_message: string | null
          first_name: string | null
          google_access_token: string | null
          google_token_expires_at: string | null
          id: string
          is_active: boolean
          can_send_new_leads: boolean
          can_send_follow_ups: boolean
          last_name: string | null
          last_new_lead_sent_at: string | null
          last_sent_at: string | null
          min_seconds_between_sends: number
          next_available_at: string
          phone_number: string | null
          role: string | null
          service_account_client_email: string
          service_account_private_key: string
          signature: string | null
          status: "active" | "error"
          variables: Record<string, string>
          user_id: string
        }
        Insert: {
          created_at?: string
          daily_send_count?: number
          daily_send_limit?: number
          display_name?: string | null
          email_address: string
          error_message?: string | null
          first_name?: string | null
          google_access_token?: string | null
          google_token_expires_at?: string | null
          id?: string
          is_active?: boolean
          can_send_new_leads?: boolean
          can_send_follow_ups?: boolean
          last_name?: string | null
          last_new_lead_sent_at?: string | null
          last_sent_at?: string | null
          min_seconds_between_sends?: number
          next_available_at?: string
          phone_number?: string | null
          role?: string | null
          service_account_client_email: string
          service_account_private_key: string
          signature?: string | null
          status?: "active" | "error"
          variables?: Record<string, string>
          user_id?: string
        }
        Update: {
          created_at?: string
          daily_send_count?: number
          daily_send_limit?: number
          display_name?: string | null
          email_address?: string
          error_message?: string | null
          first_name?: string | null
          google_access_token?: string | null
          google_token_expires_at?: string | null
          id?: string
          is_active?: boolean
          can_send_new_leads?: boolean
          can_send_follow_ups?: boolean
          last_name?: string | null
          last_new_lead_sent_at?: string | null
          last_sent_at?: string | null
          min_seconds_between_sends?: number
          next_available_at?: string
          phone_number?: string | null
          role?: string | null
          service_account_client_email?: string
          service_account_private_key?: string
          signature?: string | null
          status?: "active" | "error"
          variables?: Record<string, string>
          user_id?: string
        }
        Relationships: []
      }
      gemini_api_keys: {
        Row: {
          api_key: string
          created_at: string
          id: string
          is_active: boolean
          label: string | null
          user_id: string
        }
        Insert: {
          api_key: string
          created_at?: string
          id?: string
          is_active?: boolean
          label?: string | null
          user_id?: string
        }
        Update: {
          api_key?: string
          created_at?: string
          id?: string
          is_active?: boolean
          label?: string | null
          user_id?: string
        }
        Relationships: []
      }
      lead_imports: {
        Row: {
          campaign_id: string | null
          duplicate_leads: number
          filename: string | null
          id: string
          imported_at: string
          new_leads: number
          total_rows: number
          user_id: string
        }
        Insert: {
          campaign_id?: string | null
          duplicate_leads?: number
          filename?: string | null
          id?: string
          imported_at?: string
          new_leads?: number
          total_rows?: number
          user_id?: string
        }
        Update: {
          campaign_id?: string | null
          duplicate_leads?: number
          filename?: string | null
          id?: string
          imported_at?: string
          new_leads?: number
          total_rows?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "lead_imports_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
        ]
      }
      leads: {
        Row: {
          created_at: string
          email: string
          id: string
          imported_via: string | null
          status: "active" | "do_not_contact" | "bounced"
          status_changed_at: string | null
          status_reason: string | null
          variables: Record<string, string | number | boolean | null>
          user_id: string
        }
        Insert: {
          created_at?: string
          email: string
          id?: string
          imported_via?: string | null
          status?: "active" | "do_not_contact" | "bounced"
          status_changed_at?: string | null
          status_reason?: string | null
          variables?: Record<string, string | number | boolean | null>
          user_id?: string
        }
        Update: {
          created_at?: string
          email?: string
          id?: string
          imported_via?: string | null
          status?: "active" | "do_not_contact" | "bounced"
          status_changed_at?: string | null
          status_reason?: string | null
          variables?: Record<string, string | number | boolean | null>
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "leads_imported_via_fkey"
            columns: ["imported_via"]
            isOneToOne: false
            referencedRelation: "lead_imports"
            referencedColumns: ["id"]
          },
        ]
      }
      replies: {
        Row: {
          campaign_lead_id: string
          classification: "real" | "auto" | "bounce"
          llm_category: "interested" | "not_interested" | "out_of_office" | "wrong_person" | "undefined" | null
          gmail_message_id: string | null
          id: string
          notified_at: string | null
          received_at: string
          snippet: string | null
        }
        Insert: {
          campaign_lead_id: string
          classification: "real" | "auto" | "bounce"
          llm_category?: "interested" | "not_interested" | "out_of_office" | "wrong_person" | "undefined" | null
          gmail_message_id?: string | null
          id?: string
          notified_at?: string | null
          received_at?: string
          snippet?: string | null
        }
        Update: {
          campaign_lead_id?: string
          classification?: "real" | "auto" | "bounce"
          llm_category?: "interested" | "not_interested" | "out_of_office" | "wrong_person" | "undefined" | null
          gmail_message_id?: string | null
          id?: string
          notified_at?: string | null
          received_at?: string
          snippet?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "replies_campaign_lead_id_fkey"
            columns: ["campaign_lead_id"]
            isOneToOne: false
            referencedRelation: "campaign_leads"
            referencedColumns: ["id"]
          },
        ]
      }
      sends: {
        Row: {
          campaign_lead_id: string
          email_account_id: string
          error_message: string | null
          gmail_message_id: string | null
          gmail_thread_id: string | null
          id: string
          sent_at: string
          status: "sent" | "failed"
          step_id: string
        }
        Insert: {
          campaign_lead_id: string
          email_account_id: string
          error_message?: string | null
          gmail_message_id?: string | null
          gmail_thread_id?: string | null
          id?: string
          sent_at?: string
          status?: "sent" | "failed"
          step_id: string
        }
        Update: {
          campaign_lead_id?: string
          email_account_id?: string
          error_message?: string | null
          gmail_message_id?: string | null
          gmail_thread_id?: string | null
          id?: string
          sent_at?: string
          status?: "sent" | "failed"
          step_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "sends_campaign_lead_id_fkey"
            columns: ["campaign_lead_id"]
            isOneToOne: false
            referencedRelation: "campaign_leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sends_email_account_id_fkey"
            columns: ["email_account_id"]
            isOneToOne: false
            referencedRelation: "email_accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sends_step_id_fkey"
            columns: ["step_id"]
            isOneToOne: false
            referencedRelation: "campaign_steps"
            referencedColumns: ["id"]
          },
        ]
      }
      campaign_telegram_recipients: {
        Row: {
          campaign_id: string
          recipient_id: string
        }
        Insert: {
          campaign_id: string
          recipient_id: string
        }
        Update: {
          campaign_id?: string
          recipient_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "campaign_telegram_recipients_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaign_telegram_recipients_recipient_id_fkey"
            columns: ["recipient_id"]
            isOneToOne: false
            referencedRelation: "telegram_notify_recipients"
            referencedColumns: ["id"]
          },
        ]
      }
      telegram_notify_recipients: {
        Row: {
          bot_token: string
          chat_id: string
          created_at: string
          id: string
          is_active: boolean
          label: string | null
          user_id: string
        }
        Insert: {
          bot_token?: string
          chat_id: string
          created_at?: string
          id?: string
          is_active?: boolean
          label?: string | null
          user_id?: string
        }
        Update: {
          bot_token?: string
          chat_id?: string
          created_at?: string
          id?: string
          is_active?: boolean
          label?: string | null
          user_id?: string
        }
        Relationships: []
      }
      thread_messages: {
        Row: {
          body_text: string | null
          campaign_lead_id: string
          created_at: string
          direction: "inbound" | "outbound"
          from_address: string | null
          gmail_message_id: string
          id: string
          occurred_at: string
          subject: string | null
          telegram_notified_at: string | null
          to_address: string | null
        }
        Insert: {
          body_text?: string | null
          campaign_lead_id: string
          created_at?: string
          direction: "inbound" | "outbound"
          from_address?: string | null
          gmail_message_id: string
          id?: string
          occurred_at?: string
          subject?: string | null
          telegram_notified_at?: string | null
          to_address?: string | null
        }
        Update: {
          body_text?: string | null
          campaign_lead_id?: string
          created_at?: string
          direction?: "inbound" | "outbound"
          from_address?: string | null
          gmail_message_id?: string
          id?: string
          occurred_at?: string
          subject?: string | null
          telegram_notified_at?: string | null
          to_address?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "thread_messages_campaign_lead_id_fkey"
            columns: ["campaign_lead_id"]
            isOneToOne: false
            referencedRelation: "campaign_leads"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_statuses: {
        Row: {
          color: string
          created_at: string
          display_name: string
          icon: string
          id: string
          is_archived: boolean
          is_system: boolean
          is_terminal: boolean
          reminder_config: Json | null
          sort_order: number
          track: "positive" | "negative" | "neutral"
          user_id: string
        }
        Insert: {
          color?: string
          created_at?: string
          display_name: string
          icon?: string
          id: string
          is_archived?: boolean
          is_system?: boolean
          is_terminal?: boolean
          reminder_config?: Json | null
          sort_order?: number
          track?: "positive" | "negative" | "neutral"
          user_id: string
        }
        Update: {
          color?: string
          created_at?: string
          display_name?: string
          icon?: string
          id?: string
          is_archived?: boolean
          is_system?: boolean
          is_terminal?: boolean
          reminder_config?: Json | null
          sort_order?: number
          track?: "positive" | "negative" | "neutral"
          user_id?: string
        }
        Relationships: []
      }
      crm_pipeline_entries: {
        Row: {
          campaign_id: string | null
          closed_at: string | null
          created_at: string
          entered_at: string
          id: string
          last_sent_at: string | null
          last_sent_inbox_id: string | null
          lead_id: string
          meeting_at: string | null
          notes: string | null
          reply_id: string | null
          status_changed_at: string | null
          status_id: string
          user_id: string
        }
        Insert: {
          campaign_id?: string | null
          closed_at?: string | null
          created_at?: string
          entered_at?: string
          id?: string
          last_sent_at?: string | null
          last_sent_inbox_id?: string | null
          lead_id: string
          meeting_at?: string | null
          notes?: string | null
          reply_id?: string | null
          status_changed_at?: string | null
          status_id: string
          user_id: string
        }
        Update: {
          campaign_id?: string | null
          closed_at?: string | null
          created_at?: string
          entered_at?: string
          id?: string
          last_sent_at?: string | null
          last_sent_inbox_id?: string | null
          lead_id?: string
          meeting_at?: string | null
          notes?: string | null
          reply_id?: string | null
          status_changed_at?: string | null
          status_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_pipeline_entries_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "crm_pipeline_entries_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "crm_pipeline_entries_reply_id_fkey"
            columns: ["reply_id"]
            isOneToOne: false
            referencedRelation: "replies"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "crm_pipeline_entries_last_sent_inbox_id_fkey"
            columns: ["last_sent_inbox_id"]
            isOneToOne: false
            referencedRelation: "email_accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_status_history: {
        Row: {
          changed_at: string
          changed_by: string | null
          entry_id: string
          from_status: string | null
          id: string
          to_status: string
        }
        Insert: {
          changed_at?: string
          changed_by?: string | null
          entry_id: string
          from_status?: string | null
          id?: string
          to_status: string
        }
        Update: {
          changed_at?: string
          changed_by?: string | null
          entry_id?: string
          from_status?: string | null
          id?: string
          to_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_status_history_entry_id_fkey"
            columns: ["entry_id"]
            isOneToOne: false
            referencedRelation: "crm_pipeline_entries"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_status_activity_log: {
        Row: {
          created_at: string
          entry_id: string
          id: string
          note: string
          source: "manual" | "auto"
          user_id: string
        }
        Insert: {
          created_at?: string
          entry_id: string
          id?: string
          note: string
          source?: "manual" | "auto"
          user_id: string
        }
        Update: {
          created_at?: string
          entry_id?: string
          id?: string
          note?: string
          source?: "manual" | "auto"
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_status_activity_log_entry_id_fkey"
            columns: ["entry_id"]
            isOneToOne: false
            referencedRelation: "crm_pipeline_entries"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_reminders: {
        Row: {
          created_at: string
          entry_id: string
          fire_at: string
          fired_at: string | null
          id: string
          message: string
          recipient_id: string | null
          reminder_type: "no_response" | "meeting" | "follow_up" | "custom"
          snoozed_until: string | null
          status: "pending" | "fired" | "snoozed" | "dismissed"
          user_id: string
        }
        Insert: {
          created_at?: string
          entry_id: string
          fire_at: string
          fired_at?: string | null
          id?: string
          message: string
          recipient_id?: string | null
          reminder_type: "no_response" | "meeting" | "follow_up" | "custom"
          snoozed_until?: string | null
          status?: "pending" | "fired" | "snoozed" | "dismissed"
          user_id: string
        }
        Update: {
          created_at?: string
          entry_id?: string
          fire_at?: string
          fired_at?: string | null
          id?: string
          message?: string
          recipient_id?: string | null
          reminder_type?: "no_response" | "meeting" | "follow_up" | "custom"
          snoozed_until?: string | null
          status?: "pending" | "fired" | "snoozed" | "dismissed"
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "crm_reminders_entry_id_fkey"
            columns: ["entry_id"]
            isOneToOne: false
            referencedRelation: "crm_pipeline_entries"
            referencedColumns: ["id"]
          },
        ]
      }
      crm_settings: {
        Row: {
          created_at: string
          meeting_reminder_offset_h: number
          no_response_delay_hours: number
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          meeting_reminder_offset_h?: number
          no_response_delay_hours?: number
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          meeting_reminder_offset_h?: number
          no_response_delay_hours?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      inbox_usage_forecasts: {
        Row: {
          id: string
          user_id: string
          forecast_date: string
          calculated_at: string
          trigger_source: "cron" | "manual" | "auto"
          total_daily_capacity: number
          sent_today: number
          due_follow_ups_today: number
          follow_ups_overflow: number
          queued_pending_today: number
          queued_pending_overflow: number
          remaining_new_lead_capacity: number
          pacing_capped_capacity: number
          verdict: "can_import" | "tight" | "saturated" | "no_active_window"
          details: Json
        }
        Insert: {
          id?: string
          user_id: string
          forecast_date: string
          calculated_at?: string
          trigger_source?: "cron" | "manual" | "auto"
          total_daily_capacity?: number
          sent_today?: number
          due_follow_ups_today?: number
          follow_ups_overflow?: number
          queued_pending_today?: number
          queued_pending_overflow?: number
          remaining_new_lead_capacity?: number
          pacing_capped_capacity?: number
          verdict?: "can_import" | "tight" | "saturated" | "no_active_window"
          details?: Json
        }
        Update: {
          id?: string
          user_id?: string
          forecast_date?: string
          calculated_at?: string
          trigger_source?: "cron" | "manual" | "auto"
          total_daily_capacity?: number
          sent_today?: number
          due_follow_ups_today?: number
          follow_ups_overflow?: number
          queued_pending_today?: number
          queued_pending_overflow?: number
          remaining_new_lead_capacity?: number
          pacing_capped_capacity?: number
          verdict?: "can_import" | "tight" | "saturated" | "no_active_window"
          details?: Json
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      [_ in never]: never
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

export type Campaign = Database["public"]["Tables"]["campaigns"]["Row"]
export type CampaignInsert = Database["public"]["Tables"]["campaigns"]["Insert"]
export type CampaignUpdate = Database["public"]["Tables"]["campaigns"]["Update"]

export type EmailAccount = Database["public"]["Tables"]["email_accounts"]["Row"] & {
  sends_today?: number
}
export type EmailAccountInsert = Database["public"]["Tables"]["email_accounts"]["Insert"]
export type EmailAccountUpdate = Database["public"]["Tables"]["email_accounts"]["Update"]
export type CampaignEmailAccount = Database["public"]["Tables"]["campaign_email_accounts"]["Row"]
export type CampaignEmailAccountInsert = Database["public"]["Tables"]["campaign_email_accounts"]["Insert"]
export type CampaignEmailAccountUpdate = Database["public"]["Tables"]["campaign_email_accounts"]["Update"]

export type Lead = Database["public"]["Tables"]["leads"]["Row"]
export type LeadInsert = Database["public"]["Tables"]["leads"]["Insert"]
export type LeadUpdate = Database["public"]["Tables"]["leads"]["Update"]

export type CampaignStep = Database["public"]["Tables"]["campaign_steps"]["Row"]
export type CampaignLead = Database["public"]["Tables"]["campaign_leads"]["Row"]
export type Send = Database["public"]["Tables"]["sends"]["Row"]
export type Reply = Database["public"]["Tables"]["replies"]["Row"]
export type GeminiApiKey = Database["public"]["Tables"]["gemini_api_keys"]["Row"]
export type TelegramRecipient = Database["public"]["Tables"]["telegram_notify_recipients"]["Row"]
export type CampaignTelegramRecipient = Database["public"]["Tables"]["campaign_telegram_recipients"]["Row"]
export type ApiKey = Database["public"]["Tables"]["api_keys"]["Row"]
export type ApiKeyInsert = Database["public"]["Tables"]["api_keys"]["Insert"]

export type ThreadMessage = Database["public"]["Tables"]["thread_messages"]["Row"]
export type ThreadMessageInsert = Database["public"]["Tables"]["thread_messages"]["Insert"]

export type ForecastVerdict = "can_import" | "tight" | "saturated" | "no_active_window"
export type ForecastTriggerSource = "cron" | "manual" | "auto"

export interface InboxForecastDetail {
  inboxId: string
  emailAddress: string
  dailyLimit: number
  sentToday: number
  dueFollowUps: number
  followUpsScheduledToday: number
  followUpsOverflow: number
  queuedPendingAllocated: number
  remainingForNewLeads: number
  pacingCappedNewLeads: number
  canSendNewLeads: boolean
  canSendFollowUps: boolean
  assignedToRunnableCampaign: boolean
  assignedToNewLeadCampaign: boolean
  remainingWindowMinutes: number
  statusReason:
    | "ready"
    | "tight"
    | "saturated_by_sent"
    | "saturated_by_follow_ups"
    | "saturated_by_queued"
    | "follow_ups_only"
    | "unassigned_to_runnable_campaign"
    | "window_closed"
}

export interface CampaignForecastSummary {
  campaignId: string
  campaignName: string
  timezone: string
  sendPriority: "new_leads" | "follow_ups"
  isRunnableToday: boolean
  reasonIfNotRunnable?: "no_steps" | "outside_working_days" | "window_ended_today"
  remainingWindowMinutes: number
  dueFollowUps: number
  queuedPending: number
  deferredByCompanyCap: number
  queuedPendingOverflow: number
}

export interface InboxForecastDetailsJson {
  inboxes: InboxForecastDetail[]
  campaigns: CampaignForecastSummary[]
  activeCampaignCount: number
  runnableCampaignCount: number
  inactiveWindowCampaignCount: number
  activeInboxCount: number
  unassignedNewLeadCapacity: number
  deferredByCompanyCap: number
  hasNewLeadPriorityWarning: boolean
}

export interface InboxUsageForecastData {
  id?: string
  user_id: string
  forecast_date: string
  calculated_at: string
  trigger_source: ForecastTriggerSource
  total_daily_capacity: number
  sent_today: number
  due_follow_ups_today: number
  follow_ups_overflow: number
  queued_pending_today: number
  queued_pending_overflow: number
  remaining_new_lead_capacity: number
  pacing_capped_capacity: number
  verdict: ForecastVerdict
  details: InboxForecastDetailsJson
}
