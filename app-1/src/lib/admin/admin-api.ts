import { readAdminSession } from "@/lib/admin/admin-session";
import { apiClient } from "@/lib/api/api-client";

export type AdminUser = {
  readonly displayName: string;
  readonly email: string;
  readonly id: string;
  readonly adminRequestId: string;
  readonly adminRequest: {
    readonly category: string;
    readonly id: string;
    readonly status: "cancelled" | "completed" | "new" | "processing";
    readonly title: string;
  };
  readonly permissions: string[];
  readonly role: string;
};
export type SiteLead = {
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly details: {
    channelType?: string;
    conversationId?: string;
    checkInDate?: string;
    checkOutDate?: string;
    comment?: string;
    guestsCount?: number;
  };
  readonly email: string | null;
  readonly formCode: string;
  readonly formTitle: string;
  readonly id: string;
  readonly name: string | null;
  readonly phone: string | null;
  readonly sourcePage: string;
  readonly status: "cancelled" | "completed" | "new" | "processing";
};
export type AgentRequest = {
  readonly checkInDate: string | null;
  readonly checkOutDate: string | null;
  readonly guestName: string;
  readonly guestsCount: number;
  readonly email: string | null;
  readonly id: string;
  readonly adminRequestId: string;
  readonly adminRequest: {
    readonly category: string;
    readonly id: string;
    readonly status: "cancelled" | "completed" | "new" | "processing";
    readonly title: string;
  };
  readonly createdAt: string;
  readonly status: "cancelled" | "completed" | "new" | "processing";
  readonly roomName: string | null;
  readonly phone: string;
  readonly description: string | null;
};
export type BookingRequest = AgentRequest;
export type AdminClient = {
  readonly _count: { serviceOrders: number };
  readonly bookings: Array<{
    readonly checkInDate: string;
    readonly checkOutDate: string;
    readonly roomName: string;
    readonly status: string;
  }>;
  readonly bonusProgram: { balance: number; level: string } | null;
  readonly createdAt: string;
  readonly fullName: string | null;
  readonly email: string | null;
  readonly id: string;
  readonly phone: string;
  readonly source: "Eptera" | "Личный кабинет";
  readonly updatedAt: string;
};
export type AdminClientDetail = Omit<AdminClient, "bookings"> & {
  readonly bookings: Array<{
    readonly checkInDate: string;
    readonly checkOutDate: string;
    readonly guestsCount: number;
    readonly id: string;
    readonly paymentAmount: string | null;
    readonly paymentMethod: string;
    readonly paymentStatus: string;
    readonly roomName: string;
    readonly status: string;
    readonly totalAmount: string | null;
    readonly voucherNumber: string | null;
  }>;
  readonly serviceOrders: Array<{
    readonly id: string;
    readonly createdAt: string;
    readonly total: string;
    readonly currency: string;
    readonly items: Array<{
      readonly quantity: number;
      readonly service: { readonly name: string };
      readonly variant: { readonly name: string };
    }>;
  }>;
};
export type AdminRequest = {
  readonly lastMessage?: { author: string; createdAt: string } | null;
  readonly agentStopped?: boolean;
  readonly sourcePage?: string;
  readonly category: string;
  readonly contact: string | null;
  readonly createdAt: string;
  readonly description: string | null;
  readonly details: {
    readonly channelType?: string;
    readonly chatMode?: "agent" | "manager";
    readonly managerRequested?: boolean;
    readonly source?: string;
    readonly [key: string]: string | boolean | undefined;
  };
  readonly id: string;
  readonly _count?: { readonly chatMessages: number };
  readonly requester: string | null;
  readonly status: SiteLead["status"];
  readonly title: string;
  readonly updatedAt: string;
};
export type AdminVoiceCall = {
  readonly id: string;
  readonly provider?: string;
  readonly providerEntryId?: string | null;
  readonly callerPhone: string | null;
  readonly status: string;
  readonly outcome: string | null;
  readonly startedAt: string;
  readonly endedAt: string | null;
  readonly durationSec: number | null;
  readonly transcript: Array<{
    readonly role?: string;
    readonly text?: string;
    readonly at?: string;
    readonly startedAt?: string;
    readonly endedAt?: string;
  }>;
  readonly summary: string | null;
  readonly intent: string | null;
  readonly recordingObjectId: string | null;
  readonly providerRecordingId?: string | null;
  readonly recordingStatus?: string | null;
  readonly hasRecording: boolean;
  readonly agentAudioDurationMs: number | null;
  readonly agentAudioTruncated: boolean;
  readonly hasAgentAudio: boolean;
  readonly hasTranscript: boolean;
  readonly callbackRequest: {
    readonly guestName: string | null;
    readonly phone: string | null;
    readonly preferredTime: string | null;
    readonly reason: string;
    readonly requestedAt: string | null;
    readonly completedAt: string | null;
    readonly status: "pending" | "completed";
  } | null;
};
export type AdminNotification = {
  readonly id: string;
  readonly entityId: string;
  readonly type: "lead" | "request" | "booking";
  readonly title: string;
  readonly description: string;
  readonly status: string;
  readonly activityAt?: string;
  readonly createdAt: string;
};
export type DashboardAnalytics = {
  readonly aiHandled: number[];
  readonly aiMaximum: number;
  readonly bookingColumns: number[];
  readonly channelCounts: number[];
  readonly contacts: number[];
  readonly contactsMaximum: number;
  readonly funnelCounts: number[];
  readonly incomingCalls: number[];
  readonly incomingMaximum: number;
  readonly managerTotal: number;
  readonly requestCounts: number[];
  readonly revenue: number[];
  readonly revenueMaximum: number;
};

export type ManagerTask = {
  readonly completedAt: string | null;
  readonly description: string | null;
  readonly dueAt: string | null;
  readonly id: string;
  readonly priority: string;
  readonly status: string;
  readonly title: string;
};
type Page<TItem> = {
  readonly items: TItem[];
  readonly pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
};
const headers = () => ({ Authorization: `Bearer ${readAdminSession() ?? ""}` });
export const adminLogin = (input: { email: string; password: string }) =>
  apiClient.post<{ token: string; user: AdminUser }>(
    "/admin/auth/login",
    input,
  );
export const loadAdmin = (signal?: AbortSignal) =>
  apiClient.get<{ user: AdminUser }>("/admin/auth/me", {
    headers: headers(),
    signal,
  });
export const logoutAdmin = () =>
  apiClient.post("/admin/auth/logout", {}, { headers: headers() });
export const loadAdminNotifications = (signal?: AbortSignal) =>
  apiClient.get<{ items: AdminNotification[]; unreadCount: number }>(
    "/admin/notifications",
    { headers: headers(), signal },
  );
export const loadAdminLeads = (signal?: AbortSignal) =>
  apiClient.get<{
    items: SiteLead[];
    pagination: {
      page: number;
      pageSize: number;
      totalItems: number;
      totalPages: number;
    };
  }>("/admin/site-leads", {
    headers: headers(),
    params: { page: 1, pageSize: 100 },
    signal,
  });
export const updateAdminLead = (input: {
  leadId: string;
  status: SiteLead["status"];
}) =>
  apiClient.patch<{ lead: SiteLead }>(
    `/admin/site-leads/${input.leadId}`,
    { status: input.status },
    { headers: headers() },
  );
export const loadAdminBookings = (signal?: AbortSignal) =>
  apiClient.get<Page<AgentRequest>>("/admin/bookings", {
    headers: headers(),
    params: { page: 1, pageSize: 100 },
    signal,
  });
export const loadAdminClients = (signal?: AbortSignal) =>
  apiClient.get<Page<AdminClient>>("/admin/clients", {
    headers: headers(),
    params: { page: 1, pageSize: 100 },
    signal,
  });
export const loadAdminClient = (recordId: string, signal?: AbortSignal) =>
  apiClient.get<{ client: AdminClientDetail }>(`/admin/clients/${recordId}`, {
    headers: headers(),
    signal,
  });
export const loadAdminRequests = (signal?: AbortSignal) =>
  apiClient.get<Page<AdminRequest> & { activeCount?: number }>(
    "/admin/requests",
    {
      headers: headers(),
      params: { page: 1, pageSize: 100 },
      signal,
    },
  );
export const loadAdminVoiceCalls = (signal?: AbortSignal) =>
  apiClient.get<Page<AdminVoiceCall>>("/admin/voice-calls", {
    headers: headers(),
    params: { page: 1, pageSize: 100 },
    signal,
  });
export const loadAdminVoiceCall = (recordId: string, signal?: AbortSignal) =>
  apiClient.get<{ call: AdminVoiceCall }>(`/admin/voice-calls/${recordId}`, {
    headers: headers(),
    signal,
  });
export const reprocessAdminVoiceCall = (recordId: string) =>
  apiClient.post<{ ok: boolean }>(
    `/admin/voice-calls/${recordId}/transcription`,
    {},
    // The backend can spend up to 60 seconds per STT model and may try four
    // models in sequence, in addition to fetching the Mango recording.
    { headers: headers(), timeout: 300_000 },
  );
export const completeAdminVoiceCallback = (recordId: string) =>
  apiClient.post(
    `/admin/voice-calls/${recordId}/callback/complete`,
    {},
    { headers: headers() },
  );
export const loadAdminAnalytics = (
  start: string,
  end: string,
  signal?: AbortSignal,
) =>
  apiClient.get<{ analytics: DashboardAnalytics }>("/admin/analytics", {
    headers: headers(),
    params: { start, end },
    signal,
  });
export const loadIntegrationStatuses = (signal?: AbortSignal) =>
  apiClient.get<{ items: Array<{ id: string; configured: boolean }> }>(
    "/admin/integrations/status",
    { headers: headers(), signal },
  );
export const loadManagerTasks = (signal?: AbortSignal) =>
  apiClient.get<Page<ManagerTask>>("/admin/manager-tasks", {
    headers: headers(),
    params: { page: 1, pageSize: 100 },
    signal,
  });
export const completeManagerTask = (recordId: string) =>
  apiClient.post(
    `/admin/manager-tasks/${recordId}/complete`,
    {},
    { headers: headers() },
  );
export const markBookingPaid = (recordId: string) =>
  apiClient.post(
    `/admin/bookings/${recordId}/mark-paid`,
    {},
    { headers: headers() },
  );
export const createAdminBooking = (input: {
  checkInDate: string;
  checkOutDate: string;
  email: string | null;
  guestName: string;
  guestsCount: number;
  phone: string;
  roomName: string;
}) => apiClient.post("/admin/bookings", input, { headers: headers() });
export const updateAdminClient = (input: {
  email: string | null;
  fullName: string;
  phone: string | null;
  recordId: string;
}) =>
  apiClient.put(`/admin/clients/${input.recordId}`, input, {
    headers: headers(),
  });
export const deleteAdminClient = (recordId: string) =>
  apiClient.delete(`/admin/clients/${recordId}`, { headers: headers() });
export const updateClientBonus = (input: {
  balance: number;
  level: string;
  recordId: string;
}) =>
  apiClient.put(
    `/admin/clients/${input.recordId}/bonus`,
    { balance: input.balance, level: input.level },
    { headers: headers() },
  );
export const updateAdminRequest = (input: {
  recordId: string;
  status: SiteLead["status"];
}) =>
  apiClient.patch(
    `/admin/requests/${input.recordId}`,
    { status: input.status },
    { headers: headers() },
  );
