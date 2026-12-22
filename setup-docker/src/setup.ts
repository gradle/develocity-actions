import * as core from '@actions/core'

import * as agent from './agent'
import * as input from './input'

/**
 * Start the Docker agent, holding the access token obtained from the access key input
 */
export async function start(accessToken: string): Promise<void> {
    await agent.start({
        develocityUrl: input.getDevelocityUrl(),
        accessKey: accessToken,
        projectId: input.getDevelocityProjectId(),
        agentUrl: input.getAgentUrl(),
        agentSha256: input.getAgentSha256(),
        packageScanEnabled: input.getPackageScanEnabled(),
        allowUntrustedServer: input.getDevelocityAllowUntrustedServer(),
        buildxBuilder: input.getBuildxBuilder(),
        javaHome: input.getJavaHome(),
        shutdownTimeoutSeconds: input.getShutdownTimeout()
    })
}

/**
 * Stop the Docker agent and report the Build Scans it published
 */
export async function stop(): Promise<void> {
    const scans = await agent.stop(input.getDrainTimeout(), input.getShutdownTimeout())
    if (scans) {
        await dumpSummary(scans, input.getAddJobSummary())
    }
}

async function dumpSummary(scans: string[], addJobSummary: boolean): Promise<void> {
    if (scans.length === 0) {
        core.info('No Docker Build Scan was published')
        return
    }

    for (const scan of scans) {
        core.info(`Docker Build Scan published: ${scan}`)
    }

    if (!addJobSummary) {
        return
    }
    core.summary.addHeading('Docker Build Scans', 3)
    core.summary.addList(scans.map(scan => `<a href="${scan}">${scan}</a>`))
    await core.summary.write()
}
