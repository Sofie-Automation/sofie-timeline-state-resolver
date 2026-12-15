/** Livescope status codes returned in the `Livescope-Status` header (§3.1.2.2) */
export enum LivescopeStatus {
	OK = 0,
	NoCameraControlRight = 301,
	CameraNotAvailable = 302,
	CameraNotControllable = 303,
	UnknownOperator = 401,
	InvalidParameterValue = 403,
	OperationTimeout = 404,
	ParameterMissing = 406,
	InvalidRequest = 407,
	Conflict = 408,
	ConflictRecording = 409,
	InvalidData = 410,
	DataNotFound = 411,
	UnknownConnectionId = 501,
	TooManyClients = 503,
	InsufficientPrivilege = 507,
	RequestRefused = 508,
	Standby = 509,
	SwitchingStandby = 510,
	SwitchingIdle = 511,
}

export const LIVESCOPE_MESSAGES: Readonly<Record<number, string>> = {
	[LivescopeStatus.NoCameraControlRight]: 'No camera control right',
	[LivescopeStatus.CameraNotAvailable]: 'Camera is not available',
	[LivescopeStatus.CameraNotControllable]: 'Camera is not controllable',
	[LivescopeStatus.UnknownOperator]: 'Unknown operator (undefined command)',
	[LivescopeStatus.InvalidParameterValue]: 'Invalid parameter value',
	[LivescopeStatus.OperationTimeout]: 'Operation timeout',
	[LivescopeStatus.ParameterMissing]: 'Parameter missing',
	[LivescopeStatus.InvalidRequest]: 'Invalid request',
	[LivescopeStatus.Conflict]: 'Conflict (exclusive operation requested)',
	[LivescopeStatus.ConflictRecording]: 'Conflict (recording stream requested while migrating video)',
	[LivescopeStatus.InvalidData]: 'Invalid data',
	[LivescopeStatus.DataNotFound]: 'Data not found',
	[LivescopeStatus.UnknownConnectionId]: 'Unknown connection ID',
	[LivescopeStatus.TooManyClients]: 'Too many clients',
	[LivescopeStatus.InsufficientPrivilege]: 'Insufficient privilege',
	[LivescopeStatus.RequestRefused]: 'Request refused (temporary connection limit)',
	[LivescopeStatus.Standby]: 'Camera is in standby',
	[LivescopeStatus.SwitchingStandby]: 'Camera is switching to standby',
	[LivescopeStatus.SwitchingIdle]: 'Camera is restoring from standby',
}

/** Error raised for a failed XC request. */
export class XcError extends Error {
	/**
	 * The error message reads "<endpoint>: <reason> (HTTP <status>)",
	 *
	 * @param endpoint The XC endpoint that was called, e.g. "control.cgi"
	 * @param httpStatus The HTTP status of the response, or 0 if the camera never answered
	 * @param reason A short description of what went wrong. Leave out the endpoint and status, they are added here.
	 * @param options Pass `{ cause }` to keep the underlying error
	 */
	constructor(
		readonly endpoint: string,
		readonly httpStatus: number,
		reason: string,
		options?: ErrorOptions
	) {
		const httpStatusLabel = httpStatus === 0 ? '' : ` (HTTP ${httpStatus})`
		super(`${endpoint}: ${reason}${httpStatusLabel}`, options)
		this.name = 'XcError'
	}
}
